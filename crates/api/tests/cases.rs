use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Request, StatusCode, header},
    response::Response,
};
use forensiciq_api::{AppState, DemoCredentials, app, migrate};
use serde_json::Value;
use sqlx::{
    SqlitePool,
    sqlite::{SqliteConnectOptions, SqlitePoolOptions},
};
use tower::ServiceExt;

const INVESTIGATOR: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const REVIEWER: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

async fn demo_app_with_pool() -> (Router, SqlitePool) {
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
    (app(AppState::new(pool.clone(), credentials)), pool)
}

async fn demo_app() -> Router {
    demo_app_with_pool().await.0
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

    let unauthenticated_list = send(&app, "GET", path, None, "").await;
    assert_eq!(unauthenticated_list.status(), StatusCode::UNAUTHORIZED);
    assert_eq!(
        unauthenticated_list
            .headers()
            .get(header::WWW_AUTHENTICATE)
            .unwrap(),
        "Bearer"
    );
    assert_eq!(
        unauthenticated_list
            .headers()
            .get(header::CACHE_CONTROL)
            .unwrap(),
        "no-store"
    );

    let invalid_token = "0".repeat(64);
    assert_eq!(
        send(&app, "GET", path, Some(&invalid_token), "")
            .await
            .status(),
        StatusCode::UNAUTHORIZED
    );

    let initial = send(&app, "GET", path, Some(INVESTIGATOR), "").await;
    assert_eq!(initial.status(), StatusCode::OK);
    assert_eq!(
        initial.headers().get(header::CACHE_CONTROL).unwrap(),
        "no-store"
    );
    assert_eq!(json(initial).await, serde_json::json!([]));

    assert_eq!(
        send(&app, "POST", path, Some(REVIEWER), body)
            .await
            .status(),
        StatusCode::FORBIDDEN
    );

    let created = send(&app, "POST", path, Some(INVESTIGATOR), body).await;
    assert_eq!(created.status(), StatusCode::CREATED);
    assert_eq!(
        created.headers().get(header::CACHE_CONTROL).unwrap(),
        "no-store"
    );
    let case = json(created).await;
    assert_eq!(case["title"], "Synthetic receipt review");

    let assigned = send(&app, "GET", path, Some(INVESTIGATOR), "").await;
    assert_eq!(assigned.status(), StatusCode::OK);
    assert_eq!(
        assigned.headers().get(header::CACHE_CONTROL).unwrap(),
        "no-store"
    );
    assert_eq!(json(assigned).await, serde_json::json!([&case]));

    let unassigned = send(&app, "GET", path, Some(REVIEWER), "").await;
    assert_eq!(unassigned.status(), StatusCode::OK);
    assert_eq!(
        unassigned.headers().get(header::CACHE_CONTROL).unwrap(),
        "no-store"
    );
    assert_eq!(json(unassigned).await, serde_json::json!([]));
    let case_path = format!("{path}/{}", case["id"].as_str().unwrap());

    let found = send(&app, "GET", &case_path, Some(INVESTIGATOR), "").await;
    assert_eq!(found.status(), StatusCode::OK);
    assert_eq!(
        found.headers().get(header::CACHE_CONTROL).unwrap(),
        "no-store"
    );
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
async fn case_list_is_scoped_to_actor_and_organization_and_has_stable_order() {
    let (app, pool) = demo_app_with_pool().await;
    sqlx::raw_sql(
        "INSERT INTO cases (organization_id, id, title, purpose, created_at) VALUES
            ('forensiciq-demo', 'a', 'Earlier', 'Synthetic', '2025-01-01T00:00:00.000Z'),
            ('forensiciq-demo', 'b', 'First tie', 'Synthetic', '2025-01-02T00:00:00.000Z'),
            ('forensiciq-demo', 'c', 'Second tie', 'Synthetic', '2025-01-02T00:00:00.000Z'),
            ('forensiciq-demo', 'd', 'Reviewer case', 'Synthetic', '2025-01-03T00:00:00.000Z'),
            ('other-org', 'd', 'Foreign case', 'Synthetic', '2025-01-03T00:00:00.000Z');
         INSERT INTO case_members (organization_id, case_id, actor_id) VALUES
            ('forensiciq-demo', 'a', 'demo-investigator'),
            ('forensiciq-demo', 'b', 'demo-investigator'),
            ('forensiciq-demo', 'c', 'demo-investigator'),
            ('forensiciq-demo', 'd', 'demo-reviewer'),
            ('other-org', 'd', 'demo-investigator');",
    )
    .execute(&pool)
    .await
    .unwrap();

    let investigator_order = &["c", "b", "a"][..];
    let reviewer_order = &["d"][..];
    for (token, expected) in [
        (INVESTIGATOR, investigator_order),
        (REVIEWER, reviewer_order),
    ] {
        let listed = send(&app, "GET", "/api/v1/cases", Some(token), "").await;
        assert_eq!(listed.status(), StatusCode::OK);
        let cases = json(listed).await;
        let ids: Vec<_> = cases
            .as_array()
            .unwrap()
            .iter()
            .map(|case| case["id"].as_str().unwrap())
            .collect();
        assert_eq!(ids.as_slice(), expected);
    }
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
