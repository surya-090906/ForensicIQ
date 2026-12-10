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
const REVIEWER: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const VICTIM: &str = "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc";
const SESSION: &str = "/api/v1/demo/session";
const CASES: &str = "/api/v1/cases";

async fn state(victim: Option<&str>) -> AppState {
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
    let credentials = DemoCredentials::new(INVESTIGATOR.into(), REVIEWER.into()).unwrap();
    let credentials = match victim {
        Some(token) => credentials.with_victim(token.into()).unwrap(),
        None => credentials,
    };
    AppState::new(pool, credentials)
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
    for token in [INVESTIGATOR, REVIEWER, VICTIM] {
        assert!(!body.contains(token));
        assert!(parts.headers.values().all(|value| {
            !value
                .as_bytes()
                .windows(token.len())
                .any(|window| window == token.as_bytes())
        }));
    }
    body
}

#[tokio::test]
async fn session_is_unavailable_by_default() {
    let router = app(state(Some(VICTIM)).await);
    let response = request(&router, "GET", SESSION, None, "").await;
    body_without_tokens(response, StatusCode::NOT_FOUND).await;
}

#[tokio::test]
async fn demo_session_returns_configured_tokens_without_caching() {
    for victim in [Some(VICTIM), None] {
        let router = app(state(victim).await.with_demo_mode(true));
        let response = request(&router, "GET", SESSION, None, "").await;
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
        assert_eq!(response.headers()[header::CONTENT_TYPE], "application/json");
        let body = to_bytes(response.into_body(), 1024 * 1024).await.unwrap();
        assert_eq!(
            serde_json::from_slice::<Value>(&body).unwrap(),
            json!({
                "investigator_token": INVESTIGATOR,
                "reviewer_token": REVIEWER,
                "victim_token": victim,
            })
        );
    }
}

#[tokio::test]
async fn case_creation_adds_reviewer_only_in_demo_mode() {
    for demo_mode in [false, true] {
        let router = app(state(Some(VICTIM)).await.with_demo_mode(demo_mode));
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

        let response = request(&router, "GET", CASES, Some(REVIEWER), "").await;
        let body = body_without_tokens(response, StatusCode::OK).await;
        let expected = if demo_mode { json!([case]) } else { json!([]) };
        assert_eq!(serde_json::from_str::<Value>(&body).unwrap(), expected);

        let response = request(&router, "GET", &path, Some(REVIEWER), "").await;
        let expected = if demo_mode {
            StatusCode::OK
        } else {
            StatusCode::NOT_FOUND
        };
        body_without_tokens(response, expected).await;

        let response = request(&router, "GET", &path, None, "").await;
        body_without_tokens(response, StatusCode::UNAUTHORIZED).await;

        let response = request(&router, "GET", &path, Some(VICTIM), "").await;
        body_without_tokens(response, StatusCode::NOT_FOUND).await;

        let response = request(&router, "GET", "/health/live", None, "").await;
        body_without_tokens(response, StatusCode::NO_CONTENT).await;
    }
}
