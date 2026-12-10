mod investigation_support;

use investigation_support::{check_membership, create_case, fixture, get, upload};
use serde_json::json;

#[tokio::test]
async fn findings_flag_shared_values_and_only_timestamps_with_unknown_offsets() {
    let (app, pool) = fixture().await;
    let case = create_case(&app).await;
    let other = create_case(&app).await;
    let first = upload(
        &app,
        &case,
        "first.txt",
        "A@Example.com b@example.com\nb@example.com",
    )
    .await;
    let second = upload(
        &app,
        &case,
        "second.txt",
        "a@example.com at 2026-03-01 10:15:00 (compared with 2026-03-01T11:15:00Z)",
    )
    .await;
    upload(
        &app,
        &other,
        "other.txt",
        "b@example.com at 2026-03-02 10:15:00",
    )
    .await;

    let findings = get(&app, &case, "findings").await;
    let mut sources = [&first, &second];
    sources.sort();
    let items = findings["findings"].as_array().unwrap();
    assert_eq!(items.len(), 2);
    assert_eq!(
        items[0],
        json!({
            "rule_id": "shared-identifier", "summary": "a@example.com appears in 2 evidence items",
            "observed": ["a@example.com"], "evidence_ids": sources,
            "limitations": "A shared identifier does not show common ownership.", "review_status": "unreviewed"
        })
    );
    assert_eq!(items[1]["rule_id"], "timestamp-offset-unknown");
    assert_eq!(items[1]["observed"], json!(["2026-03-01 10:15:00"]));
    assert_eq!(items[1]["evidence_ids"], json!([second]));
    assert_eq!(items[1]["review_status"], "unreviewed");
    assert!(!items[1]["limitations"].as_str().unwrap().is_empty());
    check_membership(&app, &pool, &case, "findings", &findings).await;
}
