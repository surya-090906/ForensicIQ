use std::{path::PathBuf, sync::Arc, time::Duration};

use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Request, StatusCode, header},
    response::Response,
};
use forensiciq_api::{AppState, DemoCredentials, FsEvidenceStore, app, migrate};
use serde_json::{Value, json};
use sqlx::{
    SqlitePool,
    sqlite::{SqliteConnectOptions, SqlitePoolOptions},
};
use tokio::fs;
use tower::ServiceExt;

const TOKEN: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const IMPORTS: &str = "/api/v1/imports";

struct TempDir(PathBuf);

impl TempDir {
    fn new() -> Self {
        let path = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir(&path).unwrap();
        Self(path)
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

async fn fixture(temp: &TempDir) -> (AppState, SqlitePool) {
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
    let credentials = DemoCredentials::new(TOKEN.to_owned()).unwrap();
    let store = Arc::new(FsEvidenceStore::new(temp.0.join("evidence")));
    (
        AppState::new_with_store(pool.clone(), credentials, store),
        pool,
    )
}

async fn request(router: &Router, method: &str, path: &str) -> Response {
    let response = router
        .clone()
        .oneshot(
            Request::builder()
                .method(method)
                .uri(path)
                .header(header::AUTHORIZATION, format!("Bearer {TOKEN}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
    response
}

async fn imports(router: &Router) -> Value {
    let response = request(router, "GET", IMPORTS).await;
    assert_eq!(response.status(), StatusCode::OK);
    let raw = to_bytes(response.into_body(), 1024 * 1024).await.unwrap();
    serde_json::from_slice(&raw).unwrap()
}

async fn completed(router: &Router) -> Value {
    tokio::time::timeout(Duration::from_secs(10), async {
        loop {
            let status = imports(router).await;
            if status["scanning"] == false && !status["last_scan_at"].is_null() {
                return status;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("scan should complete")
}

async fn scan(router: &Router) -> Value {
    assert_eq!(
        request(router, "POST", "/api/v1/imports/scan")
            .await
            .status(),
        StatusCode::ACCEPTED
    );
    completed(router).await
}

fn file<'a>(status: &'a Value, path: &str) -> &'a Value {
    status["files"]
        .as_array()
        .unwrap()
        .iter()
        .find(|file| file["path"] == path)
        .unwrap()
}

async fn evidence_count(pool: &SqlitePool) -> i64 {
    sqlx::query_scalar("SELECT COUNT(*) FROM evidence")
        .fetch_one(pool)
        .await
        .unwrap()
}

#[tokio::test]
async fn startup_imports_once_and_rescan_ingests_changed_content() {
    let temp = TempDir::new();
    let (state, pool) = fixture(&temp).await;
    let inbox = temp.0.join("inbox");
    fs::create_dir_all(inbox.join("nested")).await.unwrap();
    let notes = inbox.join("nested/notes.txt");
    fs::write(&notes, "initial notes").await.unwrap();
    fs::write(inbox.join(".hidden.txt"), "hidden")
        .await
        .unwrap();
    fs::write(inbox.join("unsupported.bin"), [1]).await.unwrap();
    let oversized = fs::File::create(inbox.join("big.txt")).await.unwrap();
    oversized.set_len(2 * 1024 * 1024 + 1).await.unwrap();
    drop(oversized);
    let router = app(state.with_auto_import(vec![inbox.clone()], Duration::from_secs(3600)));

    let first = completed(&router).await;
    assert_eq!(first["dirs"], json!(["inbox"]));
    assert_eq!(first["counts"]["ingested"], 1);
    assert_eq!(first["counts"]["skipped"], 2);
    assert_eq!(first["files"].as_array().unwrap().len(), 3);
    let host_path = temp.0.to_string_lossy();
    assert!(!first.to_string().contains(host_path.as_ref()));
    let original = file(&first, "nested/notes.txt");
    assert_eq!(original["attempts"], 1);
    assert_eq!(evidence_count(&pool).await, 1);

    let second = scan(&router).await;
    assert_eq!(file(&second, "nested/notes.txt"), original);
    let ingested: i64 = sqlx::query_scalar("SELECT ingested FROM import_runs")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(ingested, 0);
    assert_eq!(evidence_count(&pool).await, 1);

    fs::write(notes, "revised notes and transaction")
        .await
        .unwrap();
    let third = scan(&router).await;
    let updated = file(&third, "nested/notes.txt");
    assert_eq!(updated["attempts"], 2);
    assert_eq!(updated["case_id"], original["case_id"]);
    assert_ne!(updated["evidence_id"], original["evidence_id"]);
    assert_eq!(evidence_count(&pool).await, 2);
    let titles: Vec<String> = sqlx::query_scalar("SELECT title FROM cases")
        .fetch_all(&pool)
        .await
        .unwrap();
    assert_eq!(titles, ["Auto import: inbox"]);
}

#[tokio::test]
async fn failed_file_has_a_reason_and_can_be_retried() {
    let temp = TempDir::new();
    let (state, _) = fixture(&temp).await;
    let inbox = temp.0.join("inbox");
    fs::create_dir(&inbox).await.unwrap();
    let damaged = inbox.join("report.json");
    fs::write(&damaged, "invalid json").await.unwrap();
    let router = app(state.with_auto_import(vec![inbox], Duration::from_secs(3600)));
    let first = completed(&router).await;
    let broken = file(&first, "report.json");
    assert_eq!(broken["status"], "failed");
    assert!(!broken["reason"].as_str().unwrap().is_empty());
    assert_eq!(broken["attempts"], 1);

    let retry = format!("{IMPORTS}/{}/retry", broken["id"].as_str().unwrap());
    assert_eq!(
        request(&router, "POST", &retry).await.status(),
        StatusCode::ACCEPTED
    );
    let second = completed(&router).await;
    let retried = file(&second, "report.json");
    assert_eq!(retried["status"], "failed");
    assert_eq!(retried["attempts"], 2);
    assert_ne!(retried["evidence_id"], broken["evidence_id"]);

    fs::write(damaged, r#"{"memo":"repaired report"}"#)
        .await
        .unwrap();
    assert_eq!(
        request(&router, "POST", &retry).await.status(),
        StatusCode::ACCEPTED
    );
    let third = completed(&router).await;
    let repaired = file(&third, "report.json");
    assert_eq!(repaired["status"], "ingested");
    assert!(repaired["reason"].is_null());
    assert_eq!(repaired["attempts"], 3);
}

#[tokio::test]
async fn imports_are_off_by_default() {
    let temp = TempDir::new();
    let (state, _) = fixture(&temp).await;
    let status = imports(&app(state)).await;
    assert_eq!(status["enabled"], false);
    assert_eq!(status["dirs"], json!([]));
    assert_eq!(status["files"], json!([]));
}
