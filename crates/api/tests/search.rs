mod investigation_support;

use axum::http::StatusCode;
use investigation_support::{
    INVESTIGATOR, check_membership, create_case, fixture, get, request, upload,
};
use serde_json::{Value, json};

fn hits(response: &Value) -> &[Value] {
    response["hits"].as_array().unwrap()
}

#[tokio::test]
async fn search_requires_all_literal_terms_and_applies_case_and_evidence_filters() {
    let (app, pool) = fixture().await;
    let case = create_case(&app).await;
    let other_case = create_case(&app).await;
    let receipt = upload(
        &app,
        &case,
        "receipt_1.txt",
        "Paid 100% A_B\nPaid 1000 A_B\nPaid 100% AXB\nOnly 100%\nOnly A_B",
    )
    .await;
    let other = upload(&app, &case, "receiptX1.txt", "paid 100% a_b").await;
    let foreign = upload(
        &app,
        &other_case,
        "receipt_1.txt",
        "paid 100% a_b foreignonly",
    )
    .await;
    let route = "search?q=%20100%25+a_b%20";
    let response = get(&app, &case, route).await;
    assert_eq!(hits(&response).len(), 2);
    assert!(hits(&response).iter().all(|hit| hit["locator"] == "line:1"
        && hit["matched_terms"] == json!(["100%", "a_b"])
        && hit["observation_revision"] == 0
        && hit["corrected"] == false));
    check_membership(&app, &pool, &case, route, &response).await;

    let filtered = get(&app, &case, &format!("{route}&filename=RECEIPT_1")).await;
    assert_eq!(hits(&filtered).len(), 1);
    assert_eq!(hits(&filtered)[0]["evidence_id"], receipt);
    assert_eq!(hits(&filtered)[0]["filename"], "receipt_1.txt");
    let filtered = get(&app, &case, &format!("{route}&evidence_id={other}")).await;
    assert_eq!(hits(&filtered).len(), 1);
    assert_eq!(hits(&filtered)[0]["evidence_id"], other);
    assert!(hits(&get(&app, &case, &format!("{route}&evidence_id={foreign}")).await).is_empty());
    assert!(hits(&get(&app, &case, "search?q=foreignonly").await).is_empty());
}

#[tokio::test]
async fn search_ranks_and_pages_through_ties() {
    let (app, _) = fixture().await;
    let case = create_case(&app).await;
    let first = upload(&app, &case, "first.txt", "alpha\nalpha ALPHA alpha\nalpha").await;
    let second = upload(&app, &case, "second.txt", "alpha").await;
    let route = "search?q=alpha";
    let full = get(&app, &case, route).await;
    let ordered = hits(&full);
    assert_eq!(ordered.len(), 4);
    assert_eq!(ordered[0]["locator"], "line:2");
    assert_eq!(ordered[0]["evidence_id"], first);
    let mut ties = [(&first, "line:1"), (&first, "line:3"), (&second, "line:1")];
    ties.sort_unstable();
    for (hit, (evidence, locator)) in ordered[1..].iter().zip(ties) {
        assert_eq!(hit["evidence_id"].as_str(), Some(evidence.as_str()));
        assert_eq!(hit["locator"], locator);
    }

    let mut path = format!("{route}&limit=1");
    for (index, hit) in ordered.iter().enumerate() {
        let page = get(&app, &case, &path).await;
        assert_eq!(hits(&page), std::slice::from_ref(hit));
        if index + 1 == ordered.len() {
            assert!(page["next_cursor"].is_null());
        } else {
            path = format!(
                "{route}&limit=1&after={}",
                page["next_cursor"].as_str().unwrap()
            );
        }
    }
}

#[tokio::test]
async fn search_uses_the_latest_revision_and_centers_a_unicode_snippet() {
    let (app, _) = fixture().await;
    let case = create_case(&app).await;
    let evidence = upload(&app, &case, "notes.txt", "Original synthetic note").await;
    let detail = get(&app, &case, &format!("evidence/{evidence}")).await;
    let observation = detail["observations"][0]["id"].as_str().unwrap();
    let path = format!("/api/v1/cases/{case}/observations/{observation}/corrections");
    let corrected = format!(
        "{} NEEDLE a\\b {} needle",
        "हिन्दी ".repeat(60),
        "தமிழ் ".repeat(60)
    );
    for content in ["Intermediate revision", &corrected] {
        let body = json!({"content": content, "reason": "Synthetic correction"}).to_string();
        let response = request(&app, "POST", &path, INVESTIGATOR, &body).await;
        assert_eq!(response.status(), StatusCode::CREATED);
    }

    let response = get(&app, &case, "search?q=needle+a%5Cb").await;
    assert_eq!(hits(&response).len(), 1);
    let hit = &hits(&response)[0];
    assert_eq!(hit["observation_id"], observation);
    assert_eq!(hit["observation_revision"], 2);
    assert_eq!(hit["corrected"], true);
    let snippet = hit["snippet"].as_str().unwrap();
    assert_eq!(snippet.chars().count(), 240);
    assert!(snippet.starts_with('…') && snippet.ends_with('…'));
    let (before, after) = snippet.split_once("NEEDLE").unwrap();
    assert!(before.contains("हिन्दी") && after.contains("தமிழ்"));
    assert!(before.chars().count().abs_diff(after.chars().count()) <= 1);
    for term in ["Original", "Intermediate"] {
        assert!(hits(&get(&app, &case, &format!("search?q={term}")).await).is_empty());
    }
}

#[tokio::test]
async fn search_validates_parameters_and_returns_exact_identifiers() {
    let (app, _) = fixture().await;
    let case = create_case(&app).await;
    let evidence = upload(&app, &case, "mail.txt", "Contact Tester@Example.com").await;
    let email = "search?q=TESTER%40EXAMPLE.COM";
    let response = get(&app, &case, email).await;
    let exact = get(
        &app,
        &case,
        "identifiers?kind=email&value=tester%40example.com",
    )
    .await;
    assert_eq!(response["identifier_matches"], exact["items"]);
    assert_eq!(response["identifier_matches"][0]["evidence_id"], evidence);
    let filtered = get(&app, &case, &format!("{email}&filename=other")).await;
    assert_eq!(filtered["identifier_matches"], json!([]));
    assert!(hits(&filtered).is_empty());
    assert!(hits(&get(&app, &case, "search?q=x&limit=50").await).is_empty());

    for route in [
        "search",
        "search?q=%20",
        &format!("search?q={}", "a".repeat(201)),
        "search?q=mail&limit=0",
        "search?q=mail&limit=51",
        "search?q=mail&limit=no",
        "search?q=mail&after=invalid",
    ] {
        let path = format!("/api/v1/cases/{case}/{route}");
        assert_eq!(
            request(&app, "GET", &path, INVESTIGATOR, "").await.status(),
            StatusCode::BAD_REQUEST
        );
    }
}

#[tokio::test]
async fn global_search_uses_the_same_rules_and_respects_membership() {
    let (app, pool) = fixture().await;
    let first = create_case(&app).await;
    let second = create_case(&app).await;
    let outside = create_case(&app).await;
    upload(&app, &first, "first.txt", "Paid 100% A_B").await;
    upload(&app, &second, "second.txt", "PAID 100% a_b").await;
    upload(&app, &second, "nonmatch.txt", "Paid 1000 A_B").await;
    upload(&app, &outside, "outside.txt", "Paid 100% A_B").await;
    investigation_support::remove_membership(&pool, &outside).await;

    let response = request(&app, "GET", "/api/v1/search?q=100%25+a_b", INVESTIGATOR, "").await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(
        response.headers()[axum::http::header::CACHE_CONTROL],
        "no-store"
    );
    let result = investigation_support::json(response).await;
    let hits = hits(&result);
    assert_eq!(hits.len(), 2);
    for case_id in [&first, &second] {
        assert!(
            hits.iter()
                .any(|hit| hit["case_id"].as_str() == Some(case_id.as_str())
                    && hit["case_title"] == "Synthetic case"
                    && hit["matched_terms"] == json!(["100%", "a_b"]))
        );
    }

    for path in [
        "/api/v1/search?q=+",
        &format!("/api/v1/search?q={}", "a".repeat(201)),
    ] {
        let response = request(&app, "GET", path, INVESTIGATOR, "").await;
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    }
}
