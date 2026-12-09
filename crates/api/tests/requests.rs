#[allow(dead_code)]
mod investigation_support;

use axum::http::StatusCode;
use investigation_support::{
    INVESTIGATOR, REVIEWER, check_reviewer, create_case, fixture, get, json, request,
};
use serde_json::{Value, json};

fn draft() -> Value {
    json!({
        "recipient_kind": "bank",
        "recipient_name": "Imaginary Ribbon Bank",
        "purpose": "Check the synthetic receipt",
        "legal_authority": "Fictional exercise authorization A-12",
        "scope": "Confirmation for synthetic receipt R-12 only",
        "due_at": "2099-05-02T01:00:00.250+02:00"
    })
}

#[tokio::test]
async fn request_workflow_preserves_scope_and_history() {
    let (app, pool) = fixture().await;
    let case = create_case(&app).await;
    check_reviewer(&app, &pool, &case, "requests", &json!({"items": []})).await;
    let base = format!("/api/v1/cases/{case}/requests");
    let response = request(&app, "POST", &base, INVESTIGATOR, &draft().to_string()).await;
    assert_eq!(response.status(), StatusCode::CREATED);
    let item = json(response).await;
    let id = item["id"].as_str().unwrap();
    assert_eq!(item["status"], "draft");
    assert_eq!(item["due_at"], "2099-05-01T23:00:00.25Z");
    assert_eq!(item["overdue"], false);

    let change = async |action: &str, actor, body: &str, expected| {
        let response = request(&app, "POST", &format!("{base}/{id}/{action}"), actor, body).await;
        assert_eq!(response.status(), expected, "{action}");
        response
    };
    let ok = StatusCode::NO_CONTENT;
    let conflict = StatusCode::CONFLICT;
    let approve = r#"{"decision":"approve","reason":"Scope matches exercise"}"#;
    let note = r#"{"note":"Recorded from synthetic paperwork"}"#;
    change("mock-send", INVESTIGATOR, "", conflict).await;
    change("submit", REVIEWER, "", StatusCode::FORBIDDEN).await;
    change("submit", INVESTIGATOR, "", ok).await;
    change("mock-send", INVESTIGATOR, "", conflict).await;
    change("decision", INVESTIGATOR, approve, StatusCode::FORBIDDEN).await;
    change(
        "decision",
        REVIEWER,
        r#"{"decision":"approve","reason":" "}"#,
        StatusCode::UNPROCESSABLE_ENTITY,
    )
    .await;

    // Model a pending request created by the reviewer identity.
    sqlx::query("UPDATE evidence_requests SET created_by = 'demo-reviewer' WHERE id = ?")
        .bind(id)
        .execute(&pool)
        .await
        .unwrap();
    change("decision", REVIEWER, approve, StatusCode::FORBIDDEN).await;
    sqlx::query("UPDATE evidence_requests SET created_by = 'demo-investigator' WHERE id = ?")
        .bind(id)
        .execute(&pool)
        .await
        .unwrap();

    change("decision", REVIEWER, approve, ok).await;
    change("decision", REVIEWER, approve, conflict).await;
    change("response", INVESTIGATOR, note, conflict).await;
    let simulated = change("mock-send", INVESTIGATOR, "", StatusCode::OK).await;
    assert_eq!(
        json(simulated).await,
        json!({"message": "simulated: nothing was sent"})
    );
    change("mock-send", INVESTIGATOR, "", conflict).await;
    change("response", INVESTIGATOR, note, conflict).await;
    change("acknowledge", INVESTIGATOR, note, ok).await;

    sqlx::query("UPDATE evidence_requests SET due_at = '2000-01-01T00:30:00+01:00' WHERE id = ?")
        .bind(id)
        .execute(&pool)
        .await
        .unwrap();
    let list = get(&app, &case, "requests").await;
    assert_eq!(list["items"][0]["status"], "acknowledged");
    assert_eq!(list["items"][0]["overdue"], true);

    change("close", INVESTIGATOR, "", conflict).await;
    change("response", INVESTIGATOR, note, ok).await;
    change("close", INVESTIGATOR, "", ok).await;
    let detail = get(&app, &case, &format!("requests/{id}")).await;
    assert_eq!(detail["status"], "closed");
    assert_eq!(detail["approved_by"], "demo-reviewer");
    assert_eq!(detail["decision_reason"], "Scope matches exercise");
    assert_eq!(detail["overdue"], false);
    let events = detail["events"].as_array().unwrap();
    let kinds = [
        "created",
        "submitted",
        "approved",
        "sent_mock",
        "acknowledged",
        "responded",
        "closed",
    ];
    assert_eq!(events.len(), kinds.len());
    let audit = get(&app, &case, "audit").await;
    let audit_events: Vec<_> = audit["events"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|event| event["target_kind"] == "request")
        .collect();
    assert_eq!(audit_events.len(), kinds.len());
    for (index, ((event, audit), kind)) in events.iter().zip(audit_events).zip(kinds).enumerate() {
        assert_eq!(event["sequence"], index + 1);
        assert_eq!(event["kind"], kind);
        assert_eq!(event["actor_id"], audit["actor_id"]);
        assert_eq!(event["detail"], audit["detail"]);
        assert_eq!(audit["target_id"], id);
        assert_eq!(audit["action"], format!("request.{kind}"));
    }
    assert_eq!(events[4]["detail"], "Recorded from synthetic paperwork");
    assert_eq!(get(&app, &case, "audit/verify").await["valid"], true);

    for statement in [
        "UPDATE request_events SET detail = 'tampered' WHERE request_id = ?",
        "DELETE FROM request_events WHERE request_id = ?",
        "INSERT OR REPLACE INTO request_events SELECT * FROM request_events WHERE request_id = ?",
    ] {
        let error = sqlx::query(statement)
            .bind(id)
            .execute(&pool)
            .await
            .unwrap_err();
        assert_eq!(
            error.as_database_error().unwrap().message(),
            "request events are append-only"
        );
    }

    let other = create_case(&app).await;
    assert_eq!(get(&app, &other, "requests").await["items"], json!([]));
    for (method, path, actor) in [
        (
            "GET",
            format!("/api/v1/cases/{other}/requests/{id}"),
            INVESTIGATOR,
        ),
        (
            "POST",
            format!("/api/v1/cases/{other}/requests/{id}/submit"),
            INVESTIGATOR,
        ),
        ("GET", format!("/api/v1/cases/{other}/requests"), REVIEWER),
        ("POST", format!("/api/v1/cases/{other}/requests"), REVIEWER),
    ] {
        assert_eq!(
            request(&app, method, &path, actor, "").await.status(),
            StatusCode::NOT_FOUND
        );
    }
}

#[tokio::test]
async fn validates_drafts_and_blocks_rejected_requests() {
    let (app, pool) = fixture().await;
    let case = create_case(&app).await;
    check_reviewer(&app, &pool, &case, "requests", &json!({"items": []})).await;
    let base = format!("/api/v1/cases/{case}/requests");
    let mut missing = draft();
    missing.as_object_mut().unwrap().remove("legal_authority");
    let mut blank = draft();
    blank["legal_authority"] = json!(" \t");
    for body in [missing, blank] {
        assert_eq!(
            request(&app, "POST", &base, INVESTIGATOR, &body.to_string())
                .await
                .status(),
            StatusCode::UNPROCESSABLE_ENTITY
        );
    }
    for due_at in [
        "2000-01-01T00:00:00Z",
        "2099-01-01T00:00:00",
        "2099-01-01T00:00:00-00:00",
    ] {
        let mut body = draft();
        body["due_at"] = json!(due_at);
        assert_eq!(
            request(&app, "POST", &base, INVESTIGATOR, &body.to_string())
                .await
                .status(),
            StatusCode::UNPROCESSABLE_ENTITY
        );
    }
    assert_eq!(
        request(&app, "POST", &base, REVIEWER, &draft().to_string())
            .await
            .status(),
        StatusCode::FORBIDDEN
    );
    let response = request(&app, "POST", &base, INVESTIGATOR, &draft().to_string()).await;
    assert_eq!(response.status(), StatusCode::CREATED);
    let item = json(response).await;
    let id = item["id"].as_str().unwrap();
    for (action, actor, payload, expected) in [
        ("submit", INVESTIGATOR, "", StatusCode::NO_CONTENT),
        (
            "decision",
            REVIEWER,
            r#"{"decision":"reject","reason":"Scope needs revision"}"#,
            StatusCode::NO_CONTENT,
        ),
        ("mock-send", INVESTIGATOR, "", StatusCode::CONFLICT),
    ] {
        assert_eq!(
            request(
                &app,
                "POST",
                &format!("{base}/{id}/{action}"),
                actor,
                payload
            )
            .await
            .status(),
            expected
        );
    }
    let detail = get(&app, &case, &format!("requests/{id}")).await;
    assert_eq!(detail["status"], "rejected");
    assert!(detail["approved_by"].is_null());
    assert_eq!(detail["decision_reason"], "Scope needs revision");
}
