use std::sync::Arc;

use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Request, StatusCode, header},
    response::Response,
};
use forensiciq_api::{
    AppState, DemoCredentials, EvidenceStore, HashFuture, StoreFuture, app, migrate,
};
use serde_json::{Value, json};
use sqlx::{
    SqlitePool,
    sqlite::{SqliteConnectOptions, SqlitePoolOptions},
};
use tower::ServiceExt;

const INVESTIGATOR: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

struct TestStore;

impl EvidenceStore for TestStore {
    fn put(&self, _key: String, _bytes: Vec<u8>) -> StoreFuture {
        Box::pin(async { Ok(()) })
    }

    fn delete(&self, _key: String) -> StoreFuture {
        Box::pin(async { Ok(()) })
    }

    fn sha256(&self, _key: String) -> HashFuture {
        Box::pin(async { Ok(None) })
    }
}

async fn fixture() -> (Router, SqlitePool) {
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(
            SqliteConnectOptions::new()
                .in_memory(true)
                .foreign_keys(true),
        )
        .await
        .unwrap();
    migrate(&pool).await.unwrap();
    let credentials = DemoCredentials::new(INVESTIGATOR.into()).unwrap();
    (
        app(AppState::new_with_store(
            pool.clone(),
            credentials,
            Arc::new(TestStore),
        )),
        pool,
    )
}

async fn request(app: &Router, method: &str, path: &str, token: &str, body: &str) -> Response {
    app.clone()
        .oneshot(
            Request::builder()
                .method(method)
                .uri(path)
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .header(header::CONTENT_TYPE, "application/json")
                .header("idempotency-key", "synthetic-collection")
                .body(Body::from(body.to_owned()))
                .unwrap(),
        )
        .await
        .unwrap()
}

async fn json(response: Response) -> Value {
    let bytes = to_bytes(response.into_body(), 1024 * 1024).await.unwrap();
    serde_json::from_slice(&bytes).unwrap()
}

async fn create_case(app: &Router) -> String {
    let response = request(
        app,
        "POST",
        "/api/v1/cases",
        INVESTIGATOR,
        r#"{"title":"Synthetic lookup","purpose":"Verify case-scoped identifier lookup"}"#,
    )
    .await;
    assert_eq!(response.status(), StatusCode::CREATED);
    json(response).await["id"].as_str().unwrap().to_owned()
}

#[tokio::test]
async fn exact_lookup_normalizes_values_and_keeps_source_links_on_replay() {
    let (app, pool) = fixture().await;
    let case = create_case(&app).await;
    let upload = format!("/api/v1/cases/{case}/evidence?filename=notes.txt");
    let notes = "Synthetic contact A@Example.COM";
    let first = request(&app, "POST", &upload, INVESTIGATOR, notes).await;
    assert_eq!(first.status(), StatusCode::CREATED);
    let evidence_id = json(first).await["id"].as_str().unwrap().to_owned();
    let lookup = format!("/api/v1/cases/{case}/identifiers");
    let email = format!("{lookup}?kind=email&value=A%40Example.COM");
    let response = request(&app, "GET", &email, INVESTIGATOR, "").await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
    let result = json(response).await;
    let detail = request(
        &app,
        "GET",
        &format!("/api/v1/cases/{case}/evidence/{evidence_id}"),
        INVESTIGATOR,
        "",
    )
    .await;
    let observation = &json(detail).await["observations"][0];
    let id = result["items"][0]["id"].as_str().unwrap();
    assert_eq!(
        result,
        json!({"items": [{
            "id": id, "kind": "email", "raw": "A@Example.COM", "normalized": "a@example.com",
            "evidence_id": evidence_id, "observation_id": observation["id"], "locator": "line:1"
        }]})
    );
    let version: String = sqlx::query_scalar("SELECT extractor_version FROM identifiers")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(version, "extract@1");
    let replay = request(&app, "POST", &upload, INVESTIGATOR, notes).await;
    assert_eq!(replay.status(), StatusCode::OK);
    assert_eq!(
        json(request(&app, "GET", &lookup, INVESTIGATOR, "").await).await,
        result
    );

    let wrong_kind = format!("{lookup}?kind=timestamp&value=a%40example.com");
    let response = request(&app, "GET", &wrong_kind, INVESTIGATOR, "").await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(json(response).await, json!({"items": []}));
    for query in ["value=a%40example.com", "kind=unknown"] {
        let response = request(&app, "GET", &format!("{lookup}?{query}"), INVESTIGATOR, "").await;
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    }
}

#[tokio::test]
async fn lookup_requires_membership_and_stays_inside_the_case() {
    let (app, pool) = fixture().await;
    let case = create_case(&app).await;
    let other = create_case(&app).await;
    let upload = format!("/api/v1/cases/{case}/evidence?filename=notes.txt");
    let response = request(&app, "POST", &upload, INVESTIGATOR, "a@example.com").await;
    assert_eq!(response.status(), StatusCode::CREATED);
    let broken = format!("/api/v1/cases/{other}/evidence?filename=notes.json");
    let response = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(&broken)
                .header(header::AUTHORIZATION, format!("Bearer {INVESTIGATOR}"))
                .body(Body::from(r#"{"contact":"a@example.com""#))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::CREATED);
    assert_eq!(json(response).await["parse_status"], "failed");

    let lookup = format!("/api/v1/cases/{case}/identifiers?kind=email&value=a%40example.com");
    sqlx::query(
        "DELETE FROM case_members WHERE organization_id = 'forensiciq-demo' AND case_id = ?",
    )
    .bind(&case)
    .execute(&pool)
    .await
    .unwrap();
    let response = request(&app, "GET", &lookup, INVESTIGATOR, "").await;
    assert_eq!(response.status(), StatusCode::NOT_FOUND);
    sqlx::query(
        "INSERT INTO case_members (organization_id, case_id, actor_id)
         VALUES ('forensiciq-demo', ?, 'demo-investigator')",
    )
    .bind(&case)
    .execute(&pool)
    .await
    .unwrap();
    let response = request(&app, "GET", &lookup, INVESTIGATOR, "").await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(json(response).await["items"].as_array().unwrap().len(), 1);

    let other_lookup =
        format!("/api/v1/cases/{other}/identifiers?kind=email&value=a%40example.com");
    let response = request(&app, "GET", &other_lookup, INVESTIGATOR, "").await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(json(response).await, json!({"items": []}));
}
