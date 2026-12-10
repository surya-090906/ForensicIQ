mod investigation_support;

use serde_json::json;

use investigation_support::{check_membership, create_case, fixture, get, upload};

#[tokio::test]
async fn authenticity_reviews_only_evidence_in_the_assigned_case() {
    let (app, pool) = fixture().await;
    let case = create_case(&app).await;
    let other_case = create_case(&app).await;
    let empty = get(&app, &case, "authenticity").await;
    assert_eq!(empty["items"], json!([]));
    assert_eq!(empty["truncated"], false);

    let original_text = "amber birch cedar dune elm fern grove hemlock iris juniper kelp lilac moss nettle oak pine quince reed spruce thyme";
    let edited_text = original_text
        .replace("amber", "AMBER")
        .replace("thyme", "willow");
    let original = upload(&app, &case, "original.txt", original_text).await;
    let copy = upload(&app, &case, "copy.txt", original_text).await;
    let edited = upload(&app, &case, "edited.txt", &edited_text).await;
    let unrelated = upload(
        &app,
        &case,
        "unrelated.txt",
        "synthetic invoice paid tomorrow",
    )
    .await;
    let failed = upload(&app, &case, "invalid.json", "{").await;
    let foreign = upload(&app, &other_case, "foreign.txt", original_text).await;

    let review = get(&app, &case, "authenticity").await;
    assert_eq!(review["truncated"], false);
    assert!(
        review["limitations"]
            .as_str()
            .unwrap()
            .contains("not proof of copying")
    );
    let items = review["items"].as_array().unwrap();
    let mut ids = [&original, &copy, &edited, &unrelated, &failed];
    ids.sort_unstable();
    let returned_ids: Vec<_> = items
        .iter()
        .map(|item| item["evidence_id"].as_str().unwrap())
        .collect();
    assert_eq!(returned_ids, ids.map(String::as_str));
    for item in items {
        assert_eq!(item["status"], "unresolved");
        assert!(
            item["status_note"]
                .as_str()
                .unwrap()
                .contains("specialist review")
        );
    }

    let item = |id: &str| items.iter().find(|item| item["evidence_id"] == id).unwrap();
    assert_eq!(item(&original)["filename"], "original.txt");
    assert_eq!(item(&original)["exact_duplicate_of"], json!([copy]));
    assert_eq!(item(&copy)["exact_duplicate_of"], json!([original]));
    assert_eq!(
        item(&original)["near_duplicates"],
        json!([{ "evidence_id": edited, "similarity": 0.89 }])
    );
    assert_eq!(
        item(&original)["review_prompts"],
        json!([
            "Compare against an independently originated record",
            "Check original headers or metadata with the source system"
        ])
    );
    assert_eq!(item(&unrelated)["near_duplicates"], json!([]));
    assert_eq!(item(&unrelated)["exact_duplicate_of"], json!([]));
    let checks = &item(&failed)["format_checks"];
    assert_eq!(checks[0]["check"], "extension_vs_media_type");
    assert_eq!(checks[0]["result"], "ok");
    assert_eq!(
        checks[1],
        json!({ "check": "parse_status", "result": "attention", "detail": "failed" })
    );
    assert_eq!(checks[2]["check"], "size_vs_observation_count");
    assert_eq!(checks[2]["result"], "attention");
    assert_eq!(checks[3]["check"], "custody_events");
    assert_eq!(checks[3]["result"], "ok");

    let isolated = get(&app, &other_case, "authenticity").await;
    assert_eq!(isolated["items"].as_array().unwrap().len(), 1);
    assert_eq!(isolated["items"][0]["evidence_id"], foreign);
    assert_eq!(isolated["items"][0]["exact_duplicate_of"], json!([]));
    assert_eq!(isolated["items"][0]["near_duplicates"], json!([]));
    check_membership(&app, &pool, &case, "authenticity", &review).await;
}
