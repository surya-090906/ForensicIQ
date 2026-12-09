mod investigation_support;

use axum::{
    Router,
    http::{StatusCode, header},
};
use investigation_support::{
    INVESTIGATOR, REVIEWER, check_reviewer, create_case, fixture, get, json as response_json,
    request, upload,
};
use serde_json::{Value, json};

async fn observation(app: &Router, case: &str, evidence: &str) -> String {
    get(app, case, &format!("evidence/{evidence}")).await["observations"][0]["id"]
        .as_str()
        .unwrap()
        .to_owned()
}

async fn post(app: &Router, case: &str, route: &str, body: Value, status: StatusCode) -> Value {
    let response = request(
        app,
        "POST",
        &format!("/api/v1/cases/{case}/{route}"),
        INVESTIGATOR,
        &body.to_string(),
    )
    .await;
    assert_eq!(response.status(), status);
    response_json(response).await
}

async fn claim(app: &Router, case: &str, sources: &[&str]) -> Value {
    let sources: Vec<_> = sources
        .iter()
        .map(|id| json!({"observation_id": id, "role": "supports"}))
        .collect();
    post(
        app,
        case,
        "claims",
        json!({
            "proposition": "Synthetic payment recorded", "kind": "observation", "sources": sources
        }),
        StatusCode::CREATED,
    )
    .await
}

async fn transaction(app: &Router, case: &str, observation: &str, status: StatusCode) -> Value {
    post(
        app,
        case,
        "transactions",
        json!({
            "provider": "Synthetic bank", "provider_reference": "demo-1", "amount_minor": 500,
            "currency": "USD", "direction": "debit", "observation_id": observation
        }),
        status,
    )
    .await
}

fn rules(gaps: &Value) -> Vec<&str> {
    gaps["gaps"]
        .as_array()
        .unwrap()
        .iter()
        .map(|gap| {
            assert_eq!(gap["review_status"], "unreviewed");
            assert!(!gap["limitations"].as_str().unwrap().is_empty());
            gap["rule_id"].as_str().unwrap()
        })
        .collect()
}

#[tokio::test]
async fn duplicate_bytes_share_a_group_and_distinct_linked_bytes_clear_the_gaps() {
    let (app, pool) = fixture().await;
    let case = create_case(&app).await;
    let other = create_case(&app).await;
    assert_eq!(get(&app, &other, "independence").await["groups"], json!([]));
    assert_eq!(get(&app, &other, "gaps").await, json!({"gaps": []}));

    let receipt = upload(&app, &case, "receipt.txt", "Synthetic payment").await;
    let copy = upload(&app, &case, "copy.txt", "Synthetic payment").await;
    upload(&app, &other, "foreign.txt", "Synthetic payment").await;
    let independence = get(&app, &case, "independence").await;
    assert_eq!(independence["independent_group_count"], 1);
    let group = &independence["groups"][0];
    let mut pairs = [(&receipt, "receipt.txt"), (&copy, "copy.txt")];
    pairs.sort_unstable();
    assert_eq!(group["evidence_ids"], json!([pairs[0].0, pairs[1].0]));
    assert_eq!(group["filenames"], json!([pairs[0].1, pairs[1].1]));
    assert_eq!(group["copies"], 2);
    assert_eq!(group["independent_origin"], "unverified");
    assert!(
        independence["limitations"]
            .as_str()
            .unwrap()
            .contains("distinct bytes (origin not verified)")
    );

    let first = observation(&app, &case, &receipt).await;
    let second = observation(&app, &case, &copy).await;
    let original_claim = claim(&app, &case, &[&first, &second]).await;
    let posted = transaction(&app, &case, &first, StatusCode::CREATED).await;
    assert_eq!(
        rules(&get(&app, &case, "gaps").await),
        [
            "single-source-claim",
            "transaction-copies-only",
            "transaction-single-source"
        ]
    );
    transaction(&app, &case, &second, StatusCode::OK).await;
    let gaps = get(&app, &case, "gaps").await;
    assert_eq!(
        rules(&gaps),
        ["single-source-claim", "transaction-copies-only"]
    );
    assert_eq!(gaps["gaps"][0]["subject_id"], original_claim["id"]);
    assert_eq!(gaps["gaps"][1]["subject_id"], posted["id"]);
    let gaps_path = format!("/api/v1/cases/{case}/gaps");
    assert_eq!(
        request(&app, "GET", &gaps_path, REVIEWER, "")
            .await
            .status(),
        StatusCode::NOT_FOUND
    );
    check_reviewer(&app, &pool, &case, "independence", &independence).await;
    let response = request(&app, "GET", &gaps_path, REVIEWER, "").await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
    assert_eq!(response_json(response).await, gaps);

    let statement = upload(&app, &case, "statement.txt", "Synthetic bank statement").await;
    let third = observation(&app, &case, &statement).await;
    transaction(&app, &case, &third, StatusCode::OK).await;
    // Claims have no source-edit route. Add a supporting link directly to the fixture.
    sqlx::query(
        "INSERT INTO claim_sources (organization_id, case_id, claim_id, observation_id, role, cited_revision)
                 VALUES ('forensiciq-demo', ?, ?, ?, 'supports', 0)",
    )
    .bind(&case)
    .bind(original_claim["id"].as_str().unwrap())
    .bind(&third)
    .execute(&pool)
    .await
    .unwrap();
    assert_eq!(get(&app, &case, "gaps").await, json!({"gaps": []}));
    assert_eq!(
        get(&app, &case, "independence").await["independent_group_count"],
        2
    );
    assert_eq!(
        get(&app, &other, "independence").await["groups"][0]["copies"],
        1
    );
    assert_eq!(get(&app, &other, "gaps").await, json!({"gaps": []}));
}

#[tokio::test]
async fn timezone_gap_requires_only_unknown_events_and_correction_marks_claim_stale() {
    let (app, _) = fixture().await;
    let case = create_case(&app).await;
    let unknown = upload(&app, &case, "unknown.txt", "2026-03-01 10:15:00").await;
    upload(
        &app,
        &case,
        "mixed.txt",
        "2026-03-01 10:15:00 and 2026-03-01T11:00:00Z",
    )
    .await;
    let gaps = get(&app, &case, "gaps").await;
    assert_eq!(rules(&gaps), ["unknown-timezone-evidence"]);
    assert_eq!(gaps["gaps"][0]["subject_id"], unknown);

    let id = observation(&app, &case, &unknown).await;
    let claim = claim(&app, &case, &[&id]).await;
    post(
        &app,
        &case,
        &format!("observations/{id}/corrections"),
        json!({"content": "Corrected synthetic note", "reason": "Source clarification"}),
        StatusCode::CREATED,
    )
    .await;
    let gaps = get(&app, &case, "gaps").await;
    assert_eq!(
        rules(&gaps),
        [
            "single-source-claim",
            "stale-claim-awaiting-revalidation",
            "unknown-timezone-evidence"
        ]
    );
    assert_eq!(gaps["gaps"][1]["subject_id"], claim["id"]);
}
