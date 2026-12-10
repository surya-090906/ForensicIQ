mod investigation_support;

use investigation_support::{check_membership, create_case, fixture, get, upload};
use serde_json::json;

#[tokio::test]
async fn timeline_sorts_utc_first_and_preserves_unknown_source_order() {
    let (app, pool) = fixture().await;
    let case = create_case(&app).await;
    let other = create_case(&app).await;
    let first = upload(
        &app, &case, "first.txt",
        "Wall clock (2026-03-01 10:15:00), then 2026-03-01T10:00:00Z.\nDate 2026-02-28\nInvalid 2026-03-01T10:15:00+24:00",
    ).await;
    let second = upload(
        &app,
        &case,
        "second.txt",
        "2026-03-01 10:15+05:30 and 2026-01-01 08:30",
    )
    .await;
    upload(&app, &other, "other.txt", "2026-01-01T00:00:00Z").await;

    let timeline = get(&app, &case, "timeline").await;
    let first_detail = get(&app, &case, &format!("evidence/{first}")).await;
    let second_detail = get(&app, &case, &format!("evidence/{second}")).await;
    let event = |id: &str, observation: &serde_json::Value, raw, utc: Option<&str>, precision| {
        json!({
            "evidence_id": id, "observation_id": observation["id"], "locator": observation["locator"],
            "raw": raw, "utc": utc, "offset": if utc.is_some() { "known" } else { "unknown" },
            "precision": precision
        })
    };
    let first_line = &first_detail["observations"][0];
    let second_file = &second_detail["observations"][0];
    let mut unknown = [
        event(&first, first_line, "2026-03-01 10:15:00", None, "second"),
        event(
            &first,
            &first_detail["observations"][1],
            "2026-02-28",
            None,
            "day",
        ),
        event(&second, second_file, "2026-01-01 08:30", None, "minute"),
    ];
    if second < first {
        unknown.rotate_right(1);
    }
    let expected = [
        event(
            &second,
            second_file,
            "2026-03-01 10:15+05:30",
            Some("2026-03-01T04:45:00Z"),
            "minute",
        ),
        event(
            &first,
            first_line,
            "2026-03-01T10:00:00Z",
            Some("2026-03-01T10:00:00Z"),
            "second",
        ),
    ];
    let events = [expected.as_slice(), &unknown].concat();
    assert_eq!(timeline, json!({ "events": events }));
    check_membership(&app, &pool, &case, "timeline", &timeline).await;
}
