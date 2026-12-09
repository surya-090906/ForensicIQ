use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Request, StatusCode, header},
    response::Response,
};
use forensiciq_api::{AppState, DemoCredentials, app, migrate};
use serde_json::Value;
use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
use tower::ServiceExt;

const INVESTIGATOR: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const REVIEWER: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

async fn demo_app() -> Router {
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
    app(AppState::new(pool, credentials))
}

async fn send(app: &Router, method: &str, path: &str, token: Option<&str>, body: &str) -> Response {
    let mut request = Request::builder()
        .method(method)
        .uri(path)
        .header(header::CONTENT_TYPE, "application/json");
    if let Some(token) = token {
        request = request.header(header::AUTHORIZATION, format!("Bearer {token}"));
    }
    app.clone()
        .oneshot(request.body(Body::from(body.to_owned())).unwrap())
        .await
        .unwrap()
}

async fn json(response: Response) -> Value {
    let bytes = to_bytes(response.into_body(), 16 * 1024).await.unwrap();
    serde_json::from_slice(&bytes).unwrap()
}

#[tokio::test]
async fn only_the_assigned_investigator_can_read_a_new_case() {
    let app = demo_app().await;
    let body = r#"{"title":" Synthetic receipt review ","purpose":"Verify a fictional receipt"}"#;
    let path = "/api/v1/cases";
    assert_eq!(
        send(&app, "POST", path, Some(REVIEWER), body)
            .await
            .status(),
        StatusCode::FORBIDDEN
    );

    let created = send(&app, "POST", path, Some(INVESTIGATOR), body).await;
    assert_eq!(created.status(), StatusCode::CREATED);
    let case = json(created).await;
    assert_eq!(case["title"], "Synthetic receipt review");
    let case_path = format!("{path}/{}", case["id"].as_str().unwrap());

    let found = send(&app, "GET", &case_path, Some(INVESTIGATOR), "").await;
    assert_eq!(found.status(), StatusCode::OK);
    assert_eq!(json(found).await, case);
    assert_eq!(
        send(&app, "GET", &case_path, Some(REVIEWER), "")
            .await
            .status(),
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        send(&app, "GET", &case_path, None, "").await.status(),
        StatusCode::UNAUTHORIZED
    );
}

#[tokio::test]
async fn case_creation_rejects_blank_fields_and_oversized_bodies() {
    let app = demo_app().await;
    let path = "/api/v1/cases";
    let blank = r#"{"title":"  ","purpose":"Synthetic fixture"}"#;
    let oversized = format!(
        r#"{{"title":"Sample","purpose":"{}"}}"#,
        "x".repeat(16 * 1024)
    );
    for (body, status) in [
        (blank, StatusCode::UNPROCESSABLE_ENTITY),
        (&oversized, StatusCode::PAYLOAD_TOO_LARGE),
    ] {
        let response = send(&app, "POST", path, Some(INVESTIGATOR), body).await;
        assert_eq!(response.status(), status);
    }
}
