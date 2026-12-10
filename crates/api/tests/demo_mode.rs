use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Request, StatusCode, header},
    response::Response,
};
use forensiciq_api::{AppState, DemoCredentials, app, migrate};
use serde_json::{Value, json};
use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
use tower::ServiceExt;

const INVESTIGATOR: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const SESSION: &str = "/api/v1/demo/session";
const CASES: &str = "/api/v1/cases";

async fn state() -> (AppState, sqlx::SqlitePool) {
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
    (AppState::new(pool.clone(), credentials), pool)
}

async fn request(
    router: &Router,
    method: &str,
    path: &str,
    token: Option<&str>,
    body: &'static str,
) -> Response {
    let mut request = Request::builder().method(method).uri(path);
    if let Some(token) = token {
        request = request.header(header::AUTHORIZATION, format!("Bearer {token}"));
    }
    router
        .clone()
        .oneshot(
            request
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(body))
                .unwrap(),
        )
        .await
        .unwrap()
}

async fn body_without_tokens(response: Response, status: StatusCode) -> String {
    assert_eq!(response.status(), status);
    let (parts, body) = response.into_parts();
    let body = String::from_utf8(to_bytes(body, 1024 * 1024).await.unwrap().to_vec()).unwrap();
    assert!(!body.contains(INVESTIGATOR));
    assert!(parts.headers.values().all(|value| {
        !value
            .as_bytes()
            .windows(INVESTIGATOR.len())
            .any(|window| window == INVESTIGATOR.as_bytes())
    }));
    body
}

#[tokio::test]
async fn session_is_unavailable_by_default() {
    let router = app(state().await.0);
    let response = request(&router, "GET", SESSION, None, "").await;
    body_without_tokens(response, StatusCode::NOT_FOUND).await;
}

#[tokio::test]
async fn demo_session_returns_only_the_investigator_token_without_caching() {
    let router = app(state().await.0.with_demo_mode(true));
    let response = request(&router, "GET", SESSION, None, "").await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
    assert_eq!(response.headers()[header::CONTENT_TYPE], "application/json");
    let body = to_bytes(response.into_body(), 1024 * 1024).await.unwrap();
    assert_eq!(
        serde_json::from_slice::<Value>(&body).unwrap(),
        json!({"investigator_token": INVESTIGATOR})
    );
}

#[tokio::test]
async fn case_creation_adds_only_the_investigator_in_either_mode() {
    for demo_mode in [false, true] {
        let (state, pool) = state().await;
        let router = app(state.with_demo_mode(demo_mode));
        let response = request(
            &router,
            "POST",
            CASES,
            Some(INVESTIGATOR),
            r#"{"title":"Synthetic case","purpose":"Verify demo membership"}"#,
        )
        .await;
        let body = body_without_tokens(response, StatusCode::CREATED).await;
        let case: Value = serde_json::from_str(&body).unwrap();
        let path = format!("{CASES}/{}", case["id"].as_str().unwrap());

        let members: Vec<String> =
            sqlx::query_scalar("SELECT actor_id FROM case_members WHERE case_id = ?")
                .bind(case["id"].as_str().unwrap())
                .fetch_all(&pool)
                .await
                .unwrap();
        assert_eq!(members, ["demo-investigator"]);

        let response = request(&router, "GET", &path, Some(INVESTIGATOR), "").await;
        body_without_tokens(response, StatusCode::OK).await;

        let response = request(&router, "GET", &path, None, "").await;
        body_without_tokens(response, StatusCode::UNAUTHORIZED).await;

        let response = request(&router, "GET", "/health/live", None, "").await;
        body_without_tokens(response, StatusCode::NO_CONTENT).await;
    }
}
