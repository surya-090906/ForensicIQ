#[allow(dead_code)]
mod investigation_support;

use axum::http::{StatusCode, header};
use investigation_support::{
    INVESTIGATOR, REVIEWER, create_case, fixture, get, json, request, upload,
};
use serde_json::{Value, json};

#[tokio::test]
async fn handover_projects_the_current_case_snapshot() {
    let (app, pool) = fixture().await;
    let case = create_case(&app).await;
    let base = format!("/api/v1/cases/{case}");
    let post = async |route: &str, actor, body: Value, status| {
        let response = request(
            &app,
            "POST",
            &format!("{base}/{route}"),
            actor,
            &body.to_string(),
        )
        .await;
        assert_eq!(response.status(), status, "{route}");
        response
    };
    let evidence_id = upload(&app, &case, "synthetic.txt", "Synthetic evidence content").await;
    let evidence = get(&app, &case, &format!("evidence/{evidence_id}")).await;
    let observation = evidence["observations"][0]["id"].as_str().unwrap();
    let claim = json(
        post(
            "claims",
            INVESTIGATOR,
            json!({
                "proposition": "A receipt was collected",
                "kind": "observation",
                "sources": [{"observation_id": observation, "role": "supports"}]
            }),
            StatusCode::CREATED,
        )
        .await,
    )
    .await;
    assert_eq!(
        request(&app, "GET", &format!("{base}/handover"), REVIEWER, "")
            .await
            .status(),
        StatusCode::NOT_FOUND
    );
    sqlx::query(
        "INSERT INTO case_members (organization_id, case_id, actor_id)
                 VALUES ('forensiciq-demo', ?, 'demo-reviewer')",
    )
    .bind(&case)
    .execute(&pool)
    .await
    .unwrap();
    let claim_id = claim["id"].as_str().unwrap();
    post(
        &format!("claims/{claim_id}/review"),
        REVIEWER,
        json!({"decision": "approve", "reason": "Synthetic review"}),
        StatusCode::NO_CONTENT,
    )
    .await;
    post(
        &format!("observations/{observation}/corrections"),
        INVESTIGATOR,
        json!({"content": "Synthetic corrected content", "reason": "Corrected receipt"}),
        StatusCode::CREATED,
    )
    .await;

    let mut receipt = json!({
        "provider": "Synthetic Pay", "provider_reference": "synthetic-1",
        "amount_minor": 75000, "currency": "INR", "direction": "debit", "observation_id": observation
    });
    let transaction = json(
        post(
            "transactions",
            INVESTIGATOR,
            receipt.clone(),
            StatusCode::CREATED,
        )
        .await,
    )
    .await;
    let transaction_id = transaction["id"].as_str().unwrap();
    receipt["amount_minor"] = json!(76000);
    let exception =
        json(post("transactions", INVESTIGATOR, receipt, StatusCode::CONFLICT).await).await;
    for (kind, amount) in [("refund", 15000), ("hold", 25000)] {
        post(
            &format!("transactions/{transaction_id}/recovery"),
            INVESTIGATOR,
            json!({"kind": kind, "amount_minor": amount}),
            StatusCode::CREATED,
        )
        .await;
    }

    let past = json(
        post(
            "tasks",
            INVESTIGATOR,
            json!({"title": "Check receipt", "due_at": "2000-01-01T00:00:00+05:30"}),
            StatusCode::CREATED,
        )
        .await,
    )
    .await;
    let future = json(
        post(
            "tasks",
            INVESTIGATOR,
            json!({"title": "Follow up", "due_at": "9999-01-01T00:00:00Z"}),
            StatusCode::CREATED,
        )
        .await,
    )
    .await;
    let completed = json(
        post(
            "tasks",
            INVESTIGATOR,
            json!({"title": "File receipt"}),
            StatusCode::CREATED,
        )
        .await,
    )
    .await;
    post(
        &format!("tasks/{}/complete", completed["id"].as_str().unwrap()),
        INVESTIGATOR,
        Value::Null,
        StatusCode::NO_CONTENT,
    )
    .await;

    let response = request(&app, "GET", &format!("{base}/handover"), REVIEWER, "").await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
    let handover = json(response).await;
    assert_eq!(
        handover["case"],
        json!({"id": case, "title": "Synthetic case", "purpose": "Verify investigation views"})
    );
    assert_eq!(handover["evidence_count"], 1);
    assert_eq!(handover["observation_count"], 1);
    assert!(!handover.to_string().contains("Synthetic evidence content"));
    assert!(!handover.to_string().contains("Synthetic corrected content"));
    assert_eq!(
        handover["claims"],
        json!({"draft": 0, "stale": 1, "approved": 0})
    );
    assert_eq!(
        handover["stale_claims"],
        json!([{
            "id": claim_id, "proposition": "A receipt was collected", "stale_reason": "Corrected receipt"
        }])
    );
    let mut past = past;
    past["overdue"] = json!(true);
    let mut future = future;
    future["overdue"] = json!(false);
    assert_eq!(handover["open_tasks"], json!([past, future]));
    assert_eq!(
        handover["open_reconciliation_exceptions"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    assert_eq!(
        handover["open_reconciliation_exceptions"][0]["id"],
        exception["exception_id"]
    );
    assert_eq!(
        handover["recovery"],
        get(&app, &case, "recovery").await["totals_by_currency"]
    );
    assert_eq!(
        handover["recovery"]["INR"],
        json!({
            "loss_minor": 75000, "refunded_minor": 15000, "held_minor": 25000,
            "outstanding_minor": 60000, "unaccounted_minor": 35000
        })
    );
    let audit = get(&app, &case, "audit").await;
    assert_eq!(
        handover["audit"],
        json!({
            "last_sequence": audit["events"].as_array().unwrap().last().unwrap()["sequence"],
            "chain_valid": true
        })
    );

    let other = create_case(&app).await;
    let empty = get(&app, &other, "handover").await;
    assert_eq!(empty["case"]["id"], other);
    assert!(empty["generated_at"].as_str().unwrap().ends_with('Z'));
    assert_eq!(empty["evidence_count"], 0);
    assert_eq!(empty["observation_count"], 0);
    assert_eq!(
        empty["claims"],
        json!({"draft": 0, "stale": 0, "approved": 0})
    );
    for key in [
        "stale_claims",
        "open_tasks",
        "open_reconciliation_exceptions",
        "unresolved_notes",
    ] {
        assert_eq!(empty[key], json!([]), "{key}");
    }
    assert_eq!(empty["recovery"], json!({}));
    assert_eq!(
        empty["audit"],
        json!({"last_sequence": 1, "chain_valid": true})
    );
}
