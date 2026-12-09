mod investigation_support;

use axum::{Router, http::StatusCode, response::Response};
use investigation_support::{
    INVESTIGATOR, REVIEWER, check_reviewer, create_case, fixture, get, json, request, upload,
};
use serde_json::{Value, json};

async fn post(app: &Router, case: &str, token: &str, body: &Value) -> Response {
    request(
        app,
        "POST",
        &format!("/api/v1/cases/{case}/transactions"),
        token,
        &body.to_string(),
    )
    .await
}

async fn observation(app: &Router, case: &str, filename: &str) -> Value {
    let evidence_id = upload(app, case, filename, "Synthetic receipt").await;
    let evidence = get(app, case, &format!("evidence/{evidence_id}")).await;
    json!({
        "observation_id": evidence["observations"][0]["id"],
        "evidence_id": evidence_id,
        "locator": evidence["observations"][0]["locator"],
    })
}

fn receipt(source: &Value) -> Value {
    json!({
        "provider": " Synthetic Pay ",
        "provider_reference": " receipt-1 ",
        "amount_minor": 1200,
        "currency": " inr ",
        "direction": " debit ",
        "occurred_at": " 2026-03-01 10:15 ",
        "observation_id": source["observation_id"],
    })
}

#[tokio::test]
async fn reconciles_duplicate_receipts_and_records_conflicts() {
    let (app, _) = fixture().await;
    let case = create_case(&app).await;
    let first = observation(&app, &case, "receipt.txt").await;
    let second = observation(&app, &case, "copy.txt").await;
    let third = observation(&app, &case, "conflict.txt").await;

    let response = post(&app, &case, INVESTIGATOR, &receipt(&first)).await;
    assert_eq!(response.status(), StatusCode::CREATED);
    let created = json(response).await;
    assert_eq!(created["provider"], "Synthetic Pay");
    assert_eq!(created["provider_reference"], "receipt-1");
    assert_eq!(created["amount_minor"], 1200);
    assert_eq!(created["currency"], "INR");
    assert_eq!(created["direction"], "debit");
    assert_eq!(created["occurred_at"], "2026-03-01 10:15");
    assert_eq!(created["sources"], json!([first]));
    assert_eq!(created["source_count"], 1);

    let mut copy = receipt(&second);
    copy["occurred_at"] = Value::Null;
    let response = post(&app, &case, INVESTIGATOR, &copy).await;
    assert_eq!(response.status(), StatusCode::OK);
    let canonical = json(response).await;
    let mut expected = created.clone();
    let mut sources = [first, second];
    sources.sort_by(|a, b| {
        a["observation_id"]
            .as_str()
            .cmp(&b["observation_id"].as_str())
    });
    expected["sources"] = json!(sources);
    expected["source_count"] = json!(2);
    assert_eq!(canonical, expected);
    assert_eq!(
        get(&app, &case, "transactions").await,
        json!({"transactions": [expected], "open_exceptions": []})
    );

    let response = post(&app, &case, INVESTIGATOR, &copy).await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(json(response).await, expected);

    let mut conflict = receipt(&third);
    conflict["amount_minor"] = json!(1300);
    let response = post(&app, &case, INVESTIGATOR, &conflict).await;
    assert_eq!(response.status(), StatusCode::CONFLICT);
    let conflict = json(response).await;

    let ledger = get(&app, &case, "transactions").await;
    assert_eq!(ledger["transactions"], json!([expected]));
    let exceptions = ledger["open_exceptions"].as_array().unwrap();
    assert_eq!(exceptions.len(), 1);
    let exception = &exceptions[0];
    assert!(uuid::Uuid::parse_str(exception["id"].as_str().unwrap()).is_ok());
    assert_eq!(exception["id"], conflict["exception_id"]);
    assert_eq!(exception["reason"], "conflicting-duplicate");
    assert_eq!(exception["status"], "open");
    assert_eq!(exception["detail"], "amount_minor");
}

#[tokio::test]
async fn validates_inputs_and_keeps_cases_isolated() {
    let (app, pool) = fixture().await;
    let case = create_case(&app).await;
    let other_case = create_case(&app).await;
    let local = receipt(&observation(&app, &case, "receipt.txt").await);
    let foreign = receipt(&observation(&app, &other_case, "receipt.txt").await);

    assert_eq!(
        post(&app, &case, REVIEWER, &local).await.status(),
        StatusCode::NOT_FOUND
    );
    let empty = json!({"transactions": [], "open_exceptions": []});
    check_reviewer(&app, &pool, &case, "transactions", &empty).await;
    assert_eq!(
        post(&app, &case, REVIEWER, &local).await.status(),
        StatusCode::FORBIDDEN
    );

    let mut zero = local.clone();
    zero["amount_minor"] = json!(0);
    let mut bad_currency = local.clone();
    bad_currency["currency"] = json!("I1R");
    let mut unknown_field = local.clone();
    unknown_field["extra"] = json!(true);
    for invalid in [&zero, &bad_currency, &foreign, &unknown_field] {
        assert_eq!(
            post(&app, &case, INVESTIGATOR, invalid).await.status(),
            StatusCode::UNPROCESSABLE_ENTITY
        );
    }
    assert_eq!(get(&app, &case, "transactions").await, empty);

    let response = post(&app, &case, INVESTIGATOR, &local).await;
    assert_eq!(response.status(), StatusCode::CREATED);
    let canonical = json(response).await;
    assert_eq!(get(&app, &other_case, "transactions").await, empty);
    let response = post(&app, &other_case, INVESTIGATOR, &foreign).await;
    assert_eq!(response.status(), StatusCode::CREATED);
    let other = json(response).await;
    assert_ne!(other["id"], canonical["id"]);
    assert_eq!(
        get(&app, &other_case, "transactions").await["transactions"],
        json!([other])
    );
    assert_eq!(
        get(&app, &case, "transactions").await["transactions"],
        json!([canonical])
    );
}
