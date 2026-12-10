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
use serde_json::Value;
use sqlx::{
    SqlitePool,
    sqlite::{SqliteConnectOptions, SqlitePoolOptions},
};
use tower::ServiceExt;

pub const INVESTIGATOR: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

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

pub async fn fixture() -> (Router, SqlitePool) {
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

pub async fn request(app: &Router, method: &str, path: &str, token: &str, body: &str) -> Response {
    app.clone()
        .oneshot(
            Request::builder()
                .method(method)
                .uri(path)
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(body.to_owned()))
                .unwrap(),
        )
        .await
        .unwrap()
}

pub async fn json(response: Response) -> Value {
    let bytes = to_bytes(response.into_body(), 1024 * 1024).await.unwrap();
    serde_json::from_slice(&bytes).unwrap()
}

pub async fn create_case(app: &Router) -> String {
    let response = request(
        app,
        "POST",
        "/api/v1/cases",
        INVESTIGATOR,
        r#"{"title":"Synthetic case","purpose":"Verify investigation views"}"#,
    )
    .await;
    assert_eq!(response.status(), StatusCode::CREATED);
    json(response).await["id"].as_str().unwrap().to_owned()
}

pub async fn upload(app: &Router, case: &str, filename: &str, content: &str) -> String {
    let path = format!("/api/v1/cases/{case}/evidence?filename={filename}");
    let response = request(app, "POST", &path, INVESTIGATOR, content).await;
    assert_eq!(response.status(), StatusCode::CREATED);
    json(response).await["id"].as_str().unwrap().to_owned()
}

pub async fn get(app: &Router, case: &str, route: &str) -> Value {
    let path = format!("/api/v1/cases/{case}/{route}");
    let response = request(app, "GET", &path, INVESTIGATOR, "").await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
    json(response).await
}

pub async fn remove_membership(pool: &SqlitePool, case: &str) {
    sqlx::query(
        "DELETE FROM case_members
         WHERE organization_id = 'forensiciq-demo' AND case_id = ? AND actor_id = 'demo-investigator'",
    )
    .bind(case)
    .execute(pool)
    .await
    .unwrap();
}

pub async fn check_membership(
    app: &Router,
    pool: &SqlitePool,
    case: &str,
    route: &str,
    expected: &Value,
) {
    let path = format!("/api/v1/cases/{case}/{route}");
    remove_membership(pool, case).await;
    let response = request(app, "GET", &path, INVESTIGATOR, "").await;
    assert_eq!(response.status(), StatusCode::NOT_FOUND);
    assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
    sqlx::query(
        "INSERT INTO case_members (organization_id, case_id, actor_id)
         VALUES ('forensiciq-demo', ?, 'demo-investigator')",
    )
    .bind(case)
    .execute(pool)
    .await
    .unwrap();
    let response = request(app, "GET", &path, INVESTIGATOR, "").await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
    assert_eq!(&json(response).await, expected);
}
