mod investigation_support;

use axum::{
    Router,
    http::{StatusCode, header},
};
use investigation_support::{
    INVESTIGATOR, check_membership, create_case, fixture, get, json as response_json,
    remove_membership, request, upload,
};
use serde_json::{Value, json};

const APPROVE: &str = r#"{"decision":"approve","reason":"Reviewed synthetic evidence"}"#;

async fn create_claim(app: &Router, case: &str, observation: Option<&str>) -> Value {
    let (kind, sources) = match observation {
        Some(id) => (
            "observation",
            json!([{"observation_id": id, "role": "supports"}]),
        ),
        None => ("inference", json!([])),
    };
    let body = json!({"proposition": "Synthetic claim", "kind": kind, "sources": sources});
    let path = format!("/api/v1/cases/{case}/claims");
    let response = request(app, "POST", &path, INVESTIGATOR, &body.to_string()).await;
    assert_eq!(response.status(), StatusCode::CREATED);
    response_json(response).await
}

#[tokio::test]
async fn approval_records_current_revisions_and_correction_invalidates_only_citing_claims() {
    let (app, pool) = fixture().await;
    let case = create_case(&app).await;
    check_membership(&app, &pool, &case, "claims", &json!([])).await;
    let evidence = upload(&app, &case, "notes.txt", "Synthetic note").await;
    let evidence = get(&app, &case, &format!("evidence/{evidence}")).await;
    let observation = evidence["observations"][0]["id"].as_str().unwrap();
    let correction = format!("/api/v1/cases/{case}/observations/{observation}/corrections");
    let correction_body = r#"{"content":"Corrected note","reason":"Synthetic correction"}"#;
    assert_eq!(
        request(&app, "POST", &correction, INVESTIGATOR, correction_body)
            .await
            .status(),
        StatusCode::CREATED
    );
    let claim = create_claim(&app, &case, Some(observation)).await;
    assert_eq!(claim["sources"][0]["revision"], 1);
    let id = claim["id"].as_str().unwrap();
    let review = format!("/api/v1/cases/{case}/claims/{id}/review");

    let response = request(&app, "POST", &review, INVESTIGATOR, APPROVE).await;
    assert_eq!(response.status(), StatusCode::NO_CONTENT);
    assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
    let approved = &get(&app, &case, "claims").await[0];
    assert_eq!(approved["status"], "approved");
    assert_eq!(approved["version"], 2);
    assert_eq!(approved["reviewed_by"], "demo-investigator");
    assert_eq!(approved["review_count"], 1);
    let snapshot: String = sqlx::query_scalar("SELECT reviewed_revisions FROM claims")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(
        serde_json::from_str::<Value>(&snapshot).unwrap(),
        json!({(observation): 1})
    );

    let unrelated = create_claim(&app, &case, None).await;
    let response = request(&app, "POST", &correction, INVESTIGATOR, correction_body).await;
    assert_eq!(response.status(), StatusCode::CREATED);
    assert_eq!(
        response_json(response).await["stale_claim_ids"],
        json!([id])
    );
    let claims = get(&app, &case, "claims").await;
    let claims = claims.as_array().unwrap();
    assert!(claims.contains(&unrelated));
    let stale = claims.iter().find(|claim| claim["id"] == id).unwrap();
    assert_eq!(stale["status"], "stale");
    assert_eq!(stale["version"], 3);
    assert_eq!(stale["review_count"], 1);

    let response = request(&app, "POST", &review, INVESTIGATOR, APPROVE).await;
    assert_eq!(response.status(), StatusCode::CONFLICT);
    assert_eq!(
        response_json(response).await,
        json!({"blocked_by": ["stale", "source_revision_changed"]})
    );

    let reject = r#"{"decision":"reject","reason":"Needs changes"}"#;
    assert_eq!(
        request(&app, "POST", &review, INVESTIGATOR, reject)
            .await
            .status(),
        StatusCode::NO_CONTENT
    );
    let claims = get(&app, &case, "claims").await;
    let draft = claims
        .as_array()
        .unwrap()
        .iter()
        .find(|claim| claim["id"] == id)
        .unwrap();
    assert_eq!(draft["status"], "draft");
    assert!(draft["stale_reason"].is_null());
    assert_eq!(draft["review_count"], 2);
    let response = request(&app, "POST", &review, INVESTIGATOR, APPROVE).await;
    assert_eq!(response.status(), StatusCode::CONFLICT);
    assert_eq!(
        response_json(response).await,
        json!({"blocked_by": ["source_revision_changed"]})
    );

    let history = sqlx::query_as::<_, (i64, String, String, String, String)>(
        "SELECT sequence, decision, reason, actor_id, created_at FROM claim_reviews ORDER BY sequence",
    ).fetch_all(&pool).await.unwrap();
    assert_eq!(history.len(), 2);
    assert_eq!(
        history[0],
        (
            1,
            "approve".into(),
            "Reviewed synthetic evidence".into(),
            "demo-investigator".into(),
            approved["reviewed_at"].as_str().unwrap().to_owned()
        )
    );
    assert_eq!(
        (
            history[1].0,
            history[1].1.as_str(),
            history[1].2.as_str(),
            history[1].3.as_str()
        ),
        (2, "reject", "Needs changes", "demo-investigator")
    );
}

#[tokio::test]
async fn investigator_can_approve_a_stale_claim_only_after_revalidation() {
    let (app, _) = fixture().await;
    let case = create_case(&app).await;
    let evidence_id = upload(&app, &case, "notes.txt", "Synthetic note").await;
    let evidence = get(&app, &case, &format!("evidence/{evidence_id}")).await;
    let observation = evidence["observations"][0]["id"].as_str().unwrap();
    let claim = create_claim(&app, &case, Some(observation)).await;
    let claim_id = claim["id"].as_str().unwrap();
    let base = format!("/api/v1/cases/{case}/claims/{claim_id}");
    let correction = format!("/api/v1/cases/{case}/observations/{observation}/corrections");
    let response = request(
        &app,
        "POST",
        &correction,
        INVESTIGATOR,
        r#"{"content":"Corrected note","reason":"Synthetic correction"}"#,
    )
    .await;
    assert_eq!(response.status(), StatusCode::CREATED);

    let review = format!("{base}/review");
    let response = request(&app, "POST", &review, INVESTIGATOR, APPROVE).await;
    assert_eq!(response.status(), StatusCode::CONFLICT);
    assert_eq!(
        response_json(response).await,
        json!({"blocked_by": ["stale", "source_revision_changed"]})
    );
    assert_eq!(get(&app, &case, "claims").await[0]["review_count"], 0);

    let response = request(
        &app,
        "POST",
        &format!("{base}/revalidate"),
        INVESTIGATOR,
        r#"{"reason":"Checked corrected note"}"#,
    )
    .await;
    assert_eq!(response.status(), StatusCode::NO_CONTENT);
    assert_eq!(get(&app, &case, "claims").await[0]["status"], "draft");

    let response = request(&app, "POST", &review, INVESTIGATOR, APPROVE).await;
    assert_eq!(response.status(), StatusCode::NO_CONTENT);
    let claims = get(&app, &case, "claims").await;
    assert_eq!(claims[0]["status"], "approved");
    assert_eq!(claims[0]["reviewed_by"], "demo-investigator");
    assert_eq!(claims[0]["review_count"], 2);
}

#[tokio::test]
async fn review_requires_case_membership_and_a_local_claim() {
    let (app, pool) = fixture().await;
    let case = create_case(&app).await;
    let other = create_case(&app).await;
    let claim = create_claim(&app, &case, None).await;
    let id = claim["id"].as_str().unwrap();
    let review = format!("/api/v1/cases/{case}/claims/{id}/review");
    remove_membership(&pool, &case).await;
    assert_eq!(
        request(&app, "POST", &review, INVESTIGATOR, APPROVE)
            .await
            .status(),
        StatusCode::NOT_FOUND
    );
    check_membership(&app, &pool, &case, "claims", &json!([claim])).await;
    check_membership(&app, &pool, &other, "claims", &json!([])).await;
    for path in [
        format!("/api/v1/cases/{other}/claims/{id}/review"),
        format!(
            "/api/v1/cases/{case}/claims/{}/review",
            uuid::Uuid::new_v4()
        ),
    ] {
        assert_eq!(
            request(&app, "POST", &path, INVESTIGATOR, APPROVE)
                .await
                .status(),
            StatusCode::NOT_FOUND
        );
    }
    for input in [
        json!({"decision": "approve", "reason": ""}),
        json!({"decision": "approve", "reason": "  "}),
        json!({"decision": "reject", "reason": "x".repeat(501)}),
        json!({"decision": "approve", "reason": "Synthetic reason", "actor_id": "forged"}),
        json!({"decision": "other", "reason": "Synthetic reason"}),
    ] {
        assert_eq!(
            request(&app, "POST", &review, INVESTIGATOR, &input.to_string())
                .await
                .status(),
            StatusCode::UNPROCESSABLE_ENTITY
        );
    }
    assert_eq!(get(&app, &case, "claims").await, json!([claim]));

    sqlx::query("UPDATE claims SET kind = 'observation' WHERE id = ?")
        .bind(id)
        .execute(&pool)
        .await
        .unwrap();
    let response = request(&app, "POST", &review, INVESTIGATOR, APPROVE).await;
    assert_eq!(response.status(), StatusCode::CONFLICT);
    assert_eq!(
        response_json(response).await,
        json!({"blocked_by": ["missing_support"]})
    );
}
