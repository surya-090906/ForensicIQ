mod investigation_support;

use investigation_support::{check_membership, create_case, fixture, get, upload};
use serde_json::json;

#[tokio::test]
async fn matches_are_case_scoped_cross_evidence_leads() {
    let (app, pool) = fixture().await;
    let case = create_case(&app).await;
    assert_eq!(get(&app, &case, "matches").await, json!({"items": []}));
    let first = upload(
        &app,
        &case,
        "first.txt",
        "same@example.test\nOther@Example.test\nalice@example.test\nAcct: 123456789012",
    )
    .await;
    assert_eq!(get(&app, &case, "matches").await, json!({"items": []}));
    let second = upload(
        &app,
        &case,
        "second.txt",
        "same@example.test\nother@example.test\nalixe@example.test\nAcct: 123456789012",
    )
    .await;
    let result = get(&app, &case, "matches").await;
    let items = result["items"].as_array().unwrap();
    assert_eq!(items.len(), 4);
    assert_eq!(items[0]["tier"], "exact");
    assert_eq!(items[0]["values"], json!(["****9012"]));
    assert_eq!(items[1]["reason"], "identical_raw");
    assert_eq!(items[2]["tier"], "normalized");
    assert_eq!(items[3]["reason"], "email_edit_distance_1");
    for item in items {
        let sources = item["observations"].as_array().unwrap();
        assert_eq!(sources.len(), 2);
        assert!(sources.iter().any(|source| source["evidence_id"] == first));
        assert!(sources.iter().any(|source| source["evidence_id"] == second));
    }
    let lookup = get(
        &app,
        &case,
        "identifiers?kind=account_number&value=123456789012",
    )
    .await;
    assert_eq!(lookup["items"].as_array().unwrap().len(), 2);
    assert_eq!(lookup["items"][0]["normalized"], "****9012");
    assert_eq!(lookup["items"][0]["raw"], "****9012");
    check_membership(&app, &pool, &case, "matches", &result).await;
}
