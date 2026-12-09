mod investigation_support;

use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Request, StatusCode, header},
    response::Response,
};
use investigation_support::{check_reviewer, create_case, fixture, get, upload};
use serde_json::{Value, json};
use tower::ServiceExt;

const INVESTIGATOR: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const REVIEWER: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

async fn post(app: &Router, case: &str, token: &str, body: &Value) -> Response {
    app.clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(format!("/api/v1/cases/{case}/claims"))
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(body.to_string()))
                .unwrap(),
        )
        .await
        .unwrap()
}

async fn create_claim(app: &Router, case: &str, body: &Value) -> Value {
    let response = post(app, case, INVESTIGATOR, body).await;
    assert_eq!(response.status(), StatusCode::CREATED);
    assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
    let bytes = to_bytes(response.into_body(), 32 * 1024).await.unwrap();
    serde_json::from_slice(&bytes).unwrap()
}

async fn observation(app: &Router, case: &str) -> String {
    let evidence = upload(app, case, "notes.txt", "Synthetic note").await;
    get(app, case, &format!("evidence/{evidence}")).await["observations"][0]["id"]
        .as_str()
        .unwrap()
        .to_owned()
}

#[tokio::test]
async fn creates_and_lists_draft_claims_in_case_order() {
    let (app, pool) = fixture().await;
    let case = create_case(&app).await;
    let other_case = create_case(&app).await;
    let source = json!({"observation_id": observation(&app, &case).await, "role": "supports"});
    let claim = create_claim(
        &app,
        &case,
        &json!({"proposition": "  A note was supplied. ", "kind": "observation", "sources": [source]}),
    )
    .await;
    assert_eq!(
        claim,
        json!({
            "id": claim["id"].as_str().unwrap(),
            "proposition": "A note was supplied.",
            "kind": "observation",
            "status": "draft",
            "stale_reason": null,
            "version": 1,
            "created_by": "demo-investigator",
            "created_at": claim["created_at"].as_str().unwrap(),
            "reviewed_by": null,
            "reviewed_at": null,
            "review_count": 0,
            "sources": [{"observation_id": source["observation_id"], "role": "supports", "revision": 0}],
        })
    );
    uuid::Uuid::parse_str(claim["id"].as_str().unwrap()).unwrap();

    let inference = json!({"proposition": "Possibly related.", "kind": "inference", "sources": []});
    let second = create_claim(&app, &case, &inference).await;
    assert_eq!(second["sources"], json!([]));
    assert_eq!(get(&app, &other_case, "claims").await, json!([]));
    let other_claim = create_claim(&app, &other_case, &inference).await;
    assert_eq!(get(&app, &other_case, "claims").await, json!([other_claim]));

    let mut expected = [&claim, &second];
    expected.sort_unstable_by_key(|&claim| {
        (
            claim["created_at"].as_str().unwrap(),
            claim["id"].as_str().unwrap(),
        )
    });
    let expected = json!(expected);
    assert_eq!(get(&app, &case, "claims").await, expected);
    assert_eq!(
        post(&app, &case, REVIEWER, &inference).await.status(),
        StatusCode::NOT_FOUND
    );
    check_reviewer(&app, &pool, &case, "claims", &expected).await;
    assert_eq!(
        post(&app, &case, REVIEWER, &inference).await.status(),
        StatusCode::FORBIDDEN
    );
}

#[tokio::test]
async fn rejects_invalid_sources_without_leaving_claims() {
    let (app, _) = fixture().await;
    let case = create_case(&app).await;
    let other_case = create_case(&app).await;
    let local = observation(&app, &case).await;
    let foreign = observation(&app, &other_case).await;
    let support = json!({"observation_id": local, "role": "supports"});
    let contradict = json!({"observation_id": local, "role": "contradicts"});
    let foreign = json!({"observation_id": foreign, "role": "supports"});
    for sources in [
        json!([]),
        json!([contradict]),
        json!([support, contradict]),
        json!([support, foreign]),
    ] {
        let input = json!({"proposition": "A note was supplied.", "kind": "observation", "sources": sources});
        assert_eq!(
            post(&app, &case, INVESTIGATOR, &input).await.status(),
            StatusCode::UNPROCESSABLE_ENTITY
        );
        assert_eq!(get(&app, &case, "claims").await, json!([]));
    }
}
