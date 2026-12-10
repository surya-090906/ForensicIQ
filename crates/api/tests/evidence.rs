use std::{io, path::PathBuf, sync::Arc};

use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Request, StatusCode, header},
    response::Response,
};
use forensiciq_api::{
    AppState, DemoCredentials, EvidenceStore, FsEvidenceStore, HashFuture, StoreFuture, app,
    migrate,
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::{
    SqlitePool,
    sqlite::{SqliteConnectOptions, SqlitePoolOptions},
};
use tower::ServiceExt;
use uuid::Uuid;

const INVESTIGATOR: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const NOTES: &str = "alpha\nbeta\ngamma\n";
const NOTES_SHA256: &str = "4fdbc441ea7b546100e086ac1e4fc5ae6749b7314311c99db05be450eca12996";
const CSV: &str = "id,note\n1,\"refund, confirmed\"\n2,\"line\nbreak\"\n";
const CSV_SHA256: &str = "60d5c9c014ff3c17608b21a8965e69759d39dbafdd043968289876fe9384cd9c";
const BROKEN_JSON: &str = "{\"amount\": 500, \"note\": \"refund\"";
const BROKEN_JSON_SHA256: &str = "bae0c1b2bbeebdb598d87921fdfad72e334b771a817ed9a109b4176abb69c8b8";
const EVENT_JSON: &str = "{\"amount\": 500, \"note\": \"refund\"}";
const EVENT_JSON_SHA256: &str = "135f26f8951b929e73ffe922a30ab40b2d9ea080fe371bd86fcd715ad19d3278";

struct Fixture {
    app: Router,
    pool: SqlitePool,
    root: PathBuf,
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
    }
}

async fn fixture() -> Fixture {
    let root = std::env::temp_dir().join(format!("forensiciq-evidence-{}", Uuid::new_v4()));
    let (app, pool) = app_with_store(Arc::new(FsEvidenceStore::new(&root))).await;
    Fixture { app, pool, root }
}

async fn app_with_store(store: Arc<dyn EvidenceStore>) -> (Router, SqlitePool) {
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
        app(AppState::new_with_store(pool.clone(), credentials, store)),
        pool,
    )
}

struct FailingStore;

impl EvidenceStore for FailingStore {
    fn put(&self, _key: String, _bytes: Vec<u8>) -> StoreFuture {
        Box::pin(async { Err(io::Error::other("synthetic storage failure")) })
    }

    fn delete(&self, _key: String) -> StoreFuture {
        Box::pin(async { Ok(()) })
    }

    fn sha256(&self, _key: String) -> HashFuture {
        Box::pin(async { Err(io::Error::other("synthetic storage failure")) })
    }
}

async fn request(
    app: &Router,
    method: &str,
    path: &str,
    token: Option<&str>,
    headers: &[(&str, &str)],
    body: impl AsRef<[u8]>,
) -> Response {
    let mut builder = Request::builder().method(method).uri(path);
    if let Some(token) = token {
        builder = builder.header(header::AUTHORIZATION, format!("Bearer {token}"));
    }
    for (name, value) in headers {
        builder = builder.header(*name, *value);
    }
    app.clone()
        .oneshot(builder.body(Body::from(body.as_ref().to_vec())).unwrap())
        .await
        .unwrap()
}

async fn send(app: &Router, method: &str, path: &str, token: Option<&str>, body: &str) -> Response {
    request(app, method, path, token, &[], body).await
}

async fn json(response: Response) -> Value {
    let bytes = to_bytes(response.into_body(), 4 * 1024 * 1024)
        .await
        .unwrap();
    serde_json::from_slice(&bytes).unwrap()
}

fn files_under(root: &std::path::Path) -> usize {
    let mut count = 0;
    let mut pending = vec![root.to_path_buf()];
    while let Some(directory) = pending.pop() {
        let Ok(entries) = std::fs::read_dir(&directory) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                pending.push(path);
            } else {
                count += 1;
            }
        }
    }
    count
}

async fn create_case(app: &Router) -> String {
    let response = request(
        app,
        "POST",
        "/api/v1/cases",
        Some(INVESTIGATOR),
        &[("content-type", "application/json")],
        r#"{"title":"Synthetic intake","purpose":"Verify fictional evidence"}"#,
    )
    .await;
    assert_eq!(response.status(), StatusCode::CREATED);
    json(response).await["id"].as_str().unwrap().to_owned()
}

async fn ingest(app: &Router, case_id: &str, filename: &str, body: impl AsRef<[u8]>) -> Response {
    request(
        app,
        "POST",
        &format!("/api/v1/cases/{case_id}/evidence?filename={filename}"),
        Some(INVESTIGATOR),
        &[("content-type", "application/octet-stream")],
        body,
    )
    .await
}

async fn get_detail(app: &Router, case_id: &str, evidence_id: &str) -> Value {
    let response = send(
        app,
        "GET",
        &format!("/api/v1/cases/{case_id}/evidence/{evidence_id}"),
        Some(INVESTIGATOR),
        "",
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    json(response).await
}

#[tokio::test]
async fn image_with_mismatched_magic_keeps_original_without_observations() {
    let fixture = fixture().await;
    let case_id = create_case(&fixture.app).await;
    let response = ingest(&fixture.app, &case_id, "notes.jpeg", NOTES).await;
    assert_eq!(response.status(), StatusCode::CREATED);
    let evidence = json(response).await;
    assert_eq!(evidence["media_type"], "image/jpeg");
    assert_eq!(evidence["sha256"], NOTES_SHA256);
    assert_eq!(evidence["parse_status"], "failed");
    assert_eq!(evidence["parse_detail"], "image_magic_mismatch");
    let detail = get_detail(&fixture.app, &case_id, evidence["id"].as_str().unwrap()).await;
    assert_eq!(detail["observations"], json!([]));
    assert_eq!(detail["custody_events"][0]["kind"], "collected");
    assert_eq!(files_under(&fixture.root), 1);
}

#[tokio::test]
async fn png_upload_with_tesseract_completes_without_server_error() {
    match tokio::process::Command::new("tesseract")
        .arg("--version")
        .output()
        .await
    {
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            println!("skipping PNG OCR integration test because tesseract is not on PATH");
            return;
        }
        result => {
            result.expect("run tesseract --version");
        }
    }

    // A hand-built 4x4 grayscale PNG with white pixels and a zlib-compressed IDAT.
    let png = hex::decode(concat!(
        "89504e470d0a1a0a0000000d49484452000000040000000408000000008c9ac1a2",
        "0000000e49444154789c63f80f040ca804009f740ff15b6183bf0000000049454e44ae426082",
    ))
    .unwrap();
    let fixture = fixture().await;
    let case_id = create_case(&fixture.app).await;
    let response = ingest(&fixture.app, &case_id, "blank.png", &png).await;
    assert_eq!(response.status(), StatusCode::CREATED);
    let evidence = json(response).await;
    assert_eq!(evidence["media_type"], "image/png");
    assert_eq!(evidence["sha256"], hex::encode(Sha256::digest(&png)));
    let detail = get_detail(&fixture.app, &case_id, evidence["id"].as_str().unwrap()).await;
    assert_eq!(detail["custody_events"][0]["kind"], "collected");
    assert_eq!(files_under(&fixture.root), 1);
    let observations = detail["observations"].as_array().unwrap();
    match evidence["parse_status"].as_str() {
        Some("parsed") => {
            assert_eq!(evidence["parse_detail"], "machine_read_ocr");
            assert!(!observations.is_empty());
            for observation in observations {
                assert_eq!(observation["parser_version"], "ocr-tesseract@1");
                assert!(
                    observation["locator"]
                        .as_str()
                        .unwrap()
                        .starts_with("line:")
                );
            }
        }
        Some("failed") => {
            assert!(matches!(
                evidence["parse_detail"].as_str(),
                Some("ocr_failed" | "ocr_no_text")
            ));
            assert!(observations.is_empty());
        }
        status => panic!("unexpected PNG parse status: {status:?}"),
    }
}

#[tokio::test]
async fn text_ingest_keeps_the_original_bytes_hash_and_line_observations() {
    let fixture = fixture().await;
    let case_id = create_case(&fixture.app).await;
    let response = ingest(&fixture.app, &case_id, "notes.txt", NOTES).await;
    assert_eq!(response.status(), StatusCode::CREATED);
    assert_eq!(
        response.headers().get(header::CACHE_CONTROL).unwrap(),
        "no-store"
    );
    let evidence = json(response).await;
    let evidence_id = evidence["id"].as_str().unwrap();
    assert_eq!(evidence["filename"], "notes.txt");
    assert_eq!(evidence["media_type"], "text/plain");
    assert_eq!(evidence["size_bytes"], 17);
    assert_eq!(evidence["sha256"], NOTES_SHA256);
    assert_eq!(evidence["parse_status"], "parsed");
    assert_eq!(evidence["parse_detail"], Value::Null);
    assert_eq!(evidence["ingested_by"], "demo-investigator");
    assert_eq!(evidence["observation_count"], 3);

    let stored = std::fs::read(
        fixture
            .root
            .join("forensiciq-demo")
            .join(&case_id)
            .join(evidence_id),
    )
    .unwrap();
    assert_eq!(stored, NOTES.as_bytes());

    let detail = get_detail(&fixture.app, &case_id, evidence_id).await;
    assert_eq!(detail["sha256"], NOTES_SHA256);
    let observations = detail["observations"].as_array().unwrap();
    assert_eq!(observations.len(), 3);
    assert_eq!(observations[0]["locator"], "line:1");
    assert_eq!(observations[0]["content"], "\"alpha\"");
    assert_eq!(observations[0]["parser_version"], "text@1");
    assert_eq!(observations[2]["locator"], "line:3");
    let custody = detail["custody_events"].as_array().unwrap();
    assert_eq!(custody.len(), 1);
    assert_eq!(custody[0]["sequence"], 1);
    assert_eq!(custody[0]["kind"], "collected");
    assert_eq!(custody[0]["actor_id"], "demo-investigator");
    assert!(
        custody[0]["detail"]
            .as_str()
            .unwrap()
            .contains(NOTES_SHA256)
    );
}

#[tokio::test]
async fn csv_ingest_handles_quoted_commas_and_newlines_with_row_locators() {
    let fixture = fixture().await;
    let case_id = create_case(&fixture.app).await;
    let evidence = json(ingest(&fixture.app, &case_id, "rows.csv", CSV).await).await;
    assert_eq!(evidence["sha256"], CSV_SHA256);
    assert_eq!(evidence["media_type"], "text/csv");
    assert_eq!(evidence["parse_status"], "parsed");
    assert_eq!(evidence["observation_count"], 2);

    let detail = get_detail(&fixture.app, &case_id, evidence["id"].as_str().unwrap()).await;
    let observations = detail["observations"].as_array().unwrap();
    assert_eq!(observations[0]["locator"], "row:2");
    assert_eq!(
        serde_json::from_str::<Value>(observations[0]["content"].as_str().unwrap()).unwrap(),
        json!({"id": "1", "note": "refund, confirmed"})
    );
    assert_eq!(observations[1]["locator"], "row:3");
    assert_eq!(
        serde_json::from_str::<Value>(observations[1]["content"].as_str().unwrap()).unwrap(),
        json!({"id": "2", "note": "line\nbreak"})
    );
}

#[tokio::test]
async fn json_ingest_records_a_root_locator() {
    let fixture = fixture().await;
    let case_id = create_case(&fixture.app).await;
    let evidence = json(ingest(&fixture.app, &case_id, "event.json", EVENT_JSON).await).await;
    assert_eq!(evidence["sha256"], EVENT_JSON_SHA256);
    assert_eq!(evidence["media_type"], "application/json");
    assert_eq!(evidence["observation_count"], 1);

    let detail = get_detail(&fixture.app, &case_id, evidence["id"].as_str().unwrap()).await;
    let observations = detail["observations"].as_array().unwrap();
    assert_eq!(observations[0]["locator"], "$");
    assert_eq!(observations[0]["parser_version"], "json@1");
    assert_eq!(
        serde_json::from_str::<Value>(observations[0]["content"].as_str().unwrap()).unwrap(),
        json!({"amount": 500, "note": "refund"})
    );
}

#[tokio::test]
async fn failed_parse_keeps_the_original_and_custody_but_no_observations() {
    let fixture = fixture().await;
    let case_id = create_case(&fixture.app).await;
    let evidence = json(ingest(&fixture.app, &case_id, "broken.json", BROKEN_JSON).await).await;
    assert_eq!(evidence["sha256"], BROKEN_JSON_SHA256);
    assert_eq!(evidence["size_bytes"], 32);
    assert_eq!(evidence["parse_status"], "failed");
    assert!(
        evidence["parse_detail"]
            .as_str()
            .unwrap()
            .contains("invalid JSON")
    );
    assert_eq!(evidence["observation_count"], 0);

    let detail = get_detail(&fixture.app, &case_id, evidence["id"].as_str().unwrap()).await;
    assert_eq!(detail["observations"], json!([]));
    assert_eq!(detail["custody_events"].as_array().unwrap().len(), 1);
    let stored = std::fs::read(
        fixture
            .root
            .join("forensiciq-demo")
            .join(&case_id)
            .join(evidence["id"].as_str().unwrap()),
    )
    .unwrap();
    assert_eq!(stored, BROKEN_JSON.as_bytes());
}

#[tokio::test]
async fn repeated_collection_keeps_separate_custody_and_retry_replays() {
    let fixture = fixture().await;
    let case_id = create_case(&fixture.app).await;
    let path = format!("/api/v1/cases/{case_id}/evidence?filename=notes.txt");
    let first = request(
        &fixture.app,
        "POST",
        &path,
        Some(INVESTIGATOR),
        &[("idempotency-key", "collect-1")],
        NOTES,
    )
    .await;
    assert_eq!(first.status(), StatusCode::CREATED);
    let first = json(first).await;
    let second = request(
        &fixture.app,
        "POST",
        &path,
        Some(INVESTIGATOR),
        &[("idempotency-key", "collect-2")],
        NOTES,
    )
    .await;
    assert_eq!(second.status(), StatusCode::CREATED);
    let second = json(second).await;
    assert_ne!(first["id"], second["id"]);
    assert_eq!(first["sha256"], second["sha256"]);

    let replay = request(
        &fixture.app,
        "POST",
        &path,
        Some(INVESTIGATOR),
        &[("idempotency-key", "collect-1")],
        NOTES,
    )
    .await;
    assert_eq!(replay.status(), StatusCode::OK);
    let replay = json(replay).await;
    assert_eq!(replay["id"], first["id"]);
    assert_eq!(replay["observation_count"], 3);

    let mismatch = request(
        &fixture.app,
        "POST",
        &path,
        Some(INVESTIGATOR),
        &[("idempotency-key", "collect-1")],
        "different bytes",
    )
    .await;
    assert_eq!(mismatch.status(), StatusCode::CONFLICT);

    let listed = json(
        send(
            &fixture.app,
            "GET",
            &format!("/api/v1/cases/{case_id}/evidence"),
            Some(INVESTIGATOR),
            "",
        )
        .await,
    )
    .await;
    assert_eq!(listed.as_array().unwrap().len(), 2);

    let other_case = create_case(&fixture.app).await;
    let conflict = request(
        &fixture.app,
        "POST",
        &format!("/api/v1/cases/{other_case}/evidence?filename=notes.txt"),
        Some(INVESTIGATOR),
        &[("idempotency-key", "collect-1")],
        NOTES,
    )
    .await;
    assert_eq!(conflict.status(), StatusCode::CONFLICT);
}

#[tokio::test]
async fn storage_failure_is_not_acknowledged_and_leaves_no_row() {
    let (app, _pool) = app_with_store(Arc::new(FailingStore)).await;
    let case_id = create_case(&app).await;
    let response = ingest(&app, &case_id, "notes.txt", NOTES).await;
    assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
    let listed = json(
        send(
            &app,
            "GET",
            &format!("/api/v1/cases/{case_id}/evidence"),
            Some(INVESTIGATOR),
            "",
        )
        .await,
    )
    .await;
    assert_eq!(listed, json!([]));
}

#[tokio::test]
async fn non_utf8_upload_keeps_the_raw_hash_without_observations() {
    let fixture = fixture().await;
    let case_id = create_case(&fixture.app).await;
    let bytes = vec![0xff, 0xfe, 0x00, 0x41];
    let sha256 = hex::encode(Sha256::digest(&bytes));
    let upload = Request::builder()
        .method("POST")
        .uri(format!("/api/v1/cases/{case_id}/evidence?filename=raw.txt"))
        .header(header::AUTHORIZATION, format!("Bearer {INVESTIGATOR}"))
        .body(Body::from(bytes))
        .unwrap();
    let response = fixture.app.clone().oneshot(upload).await.unwrap();
    assert_eq!(response.status(), StatusCode::CREATED);
    let evidence = json(response).await;
    assert_eq!(evidence["sha256"], sha256);
    assert_eq!(evidence["size_bytes"], 4);
    assert_eq!(evidence["parse_status"], "failed");
    assert_eq!(evidence["parse_detail"], "input is not valid UTF-8");
    assert_eq!(evidence["observation_count"], 0);
}

#[tokio::test]
async fn database_failure_after_storage_removes_the_staged_original() {
    let fixture = fixture().await;
    let case_id = create_case(&fixture.app).await;
    sqlx::query("DROP TABLE ingest_requests")
        .execute(&fixture.pool)
        .await
        .unwrap();
    let response = request(
        &fixture.app,
        "POST",
        &format!("/api/v1/cases/{case_id}/evidence?filename=notes.txt"),
        Some(INVESTIGATOR),
        &[("idempotency-key", "will-fail")],
        NOTES,
    )
    .await;
    assert_eq!(response.status(), StatusCode::INTERNAL_SERVER_ERROR);
    let listed = json(
        send(
            &fixture.app,
            "GET",
            &format!("/api/v1/cases/{case_id}/evidence"),
            Some(INVESTIGATOR),
            "",
        )
        .await,
    )
    .await;
    assert_eq!(listed, json!([]));
    assert_eq!(files_under(&fixture.root), 0);
}

#[tokio::test]
async fn ingestion_rejects_unsupported_inputs_and_scopes_access() {
    let fixture = fixture().await;
    let case_id = create_case(&fixture.app).await;
    let evidence_path = format!("/api/v1/cases/{case_id}/evidence");
    let list_path = evidence_path.clone();
    let evidence = json(ingest(&fixture.app, &case_id, "notes.txt", NOTES).await).await;
    let detail_path = format!("{evidence_path}/{}", evidence["id"].as_str().unwrap());

    assert_eq!(
        ingest(&fixture.app, &case_id, "notes.exe", NOTES)
            .await
            .status(),
        StatusCode::UNPROCESSABLE_ENTITY
    );
    assert_eq!(
        ingest(&fixture.app, &case_id, "notes.txt", "")
            .await
            .status(),
        StatusCode::UNPROCESSABLE_ENTITY
    );
    assert_eq!(
        ingest(&fixture.app, &case_id, "..%2Fescape.txt", NOTES)
            .await
            .status(),
        StatusCode::UNPROCESSABLE_ENTITY
    );
    assert_eq!(
        ingest(&fixture.app, &case_id, "a%5Cb.txt", NOTES)
            .await
            .status(),
        StatusCode::UNPROCESSABLE_ENTITY
    );
    assert_eq!(
        request(
            &fixture.app,
            "POST",
            &format!("{evidence_path}?filename=notes.txt"),
            Some(INVESTIGATOR),
            &[("idempotency-key", "")],
            NOTES
        )
        .await
        .status(),
        StatusCode::UNPROCESSABLE_ENTITY
    );
    assert_eq!(
        request(
            &fixture.app,
            "POST",
            &evidence_path,
            Some(INVESTIGATOR),
            &[],
            NOTES
        )
        .await
        .status(),
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        request(
            &fixture.app,
            "POST",
            &format!("{evidence_path}?filename=notes.txt"),
            None,
            &[],
            NOTES
        )
        .await
        .status(),
        StatusCode::UNAUTHORIZED
    );
    sqlx::query(
        "DELETE FROM case_members WHERE organization_id = 'forensiciq-demo' AND case_id = ?",
    )
    .bind(&case_id)
    .execute(&fixture.pool)
    .await
    .unwrap();
    assert_eq!(
        request(
            &fixture.app,
            "POST",
            &format!("{evidence_path}?filename=notes.txt"),
            Some(INVESTIGATOR),
            &[],
            NOTES
        )
        .await
        .status(),
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        send(&fixture.app, "GET", &list_path, Some(INVESTIGATOR), "")
            .await
            .status(),
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        send(&fixture.app, "GET", &detail_path, Some(INVESTIGATOR), "")
            .await
            .status(),
        StatusCode::NOT_FOUND
    );

    sqlx::query(
        "INSERT INTO case_members (organization_id, case_id, actor_id)
         VALUES ('forensiciq-demo', ?, 'demo-investigator')",
    )
    .bind(&case_id)
    .execute(&fixture.pool)
    .await
    .unwrap();
    assert_eq!(
        send(&fixture.app, "GET", &list_path, Some(INVESTIGATOR), "")
            .await
            .status(),
        StatusCode::OK
    );
    assert_eq!(
        send(&fixture.app, "GET", &detail_path, Some(INVESTIGATOR), "")
            .await
            .status(),
        StatusCode::OK
    );
    let other_case = create_case(&fixture.app).await;
    assert_eq!(
        send(
            &fixture.app,
            "GET",
            &format!(
                "/api/v1/cases/{other_case}/evidence/{}",
                evidence["id"].as_str().unwrap()
            ),
            Some(INVESTIGATOR),
            ""
        )
        .await
        .status(),
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        send(
            &fixture.app,
            "GET",
            "/api/v1/cases/not-a-uuid/evidence",
            Some(INVESTIGATOR),
            ""
        )
        .await
        .status(),
        StatusCode::NOT_FOUND
    );
}

#[tokio::test]
async fn oversized_uploads_are_rejected_before_parsing() {
    let fixture = fixture().await;
    let case_id = create_case(&fixture.app).await;
    let body = "a".repeat(2 * 1024 * 1024 + 1);
    let response = ingest(&fixture.app, &case_id, "big.txt", &body).await;
    assert_eq!(response.status(), StatusCode::PAYLOAD_TOO_LARGE);
}

#[tokio::test]
async fn pdf_text_layer_and_parse_failure_keep_custody() {
    use std::fmt::Write as _;

    let fixture = fixture().await;
    let case_id = create_case(&fixture.app).await;
    let stream = "BT /F1 12 Tf 10 20 Td (Synthetic PDF text) Tj ET";
    let mut pdf = "%PDF-1.4\n".to_owned();
    let objects = [
        "<< /Type /Catalog /Pages 2 0 R >>".to_owned(),
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_owned(),
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>".to_owned(),
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>".to_owned(),
        format!("<< /Length {} >>\nstream\n{stream}\nendstream", stream.len()),
    ];
    let mut offsets = Vec::new();
    for (index, object) in objects.iter().enumerate() {
        offsets.push(pdf.len());
        writeln!(pdf, "{} 0 obj\n{object}\nendobj", index + 1).unwrap();
    }
    let xref = pdf.len();
    pdf.push_str("xref\n0 6\n0000000000 65535 f \n");
    for offset in offsets {
        writeln!(pdf, "{offset:010} 00000 n ").unwrap();
    }
    writeln!(
        pdf,
        "trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF"
    )
    .unwrap();

    let no_text = pdf.replace("Tj ET", "  ET ");
    for (filename, body, status, count) in [
        ("valid.pdf", pdf.as_str(), "parsed", 1),
        ("no-text.pdf", no_text.as_str(), "failed", 0),
        ("bad.pdf", "%PDF-1.4\nmalformed", "failed", 0),
    ] {
        let response = ingest(&fixture.app, &case_id, filename, body).await;
        assert_eq!(response.status(), StatusCode::CREATED);
        let evidence = json(response).await;
        assert_eq!(
            evidence["sha256"],
            hex::encode(Sha256::digest(body.as_bytes()))
        );
        assert_eq!(evidence["parse_status"], status);
        assert_eq!(evidence["observation_count"], count);
        let id = evidence["id"].as_str().unwrap();
        let path = format!("/api/v1/cases/{case_id}/evidence/{id}");
        let detail = json(send(&fixture.app, "GET", &path, Some(INVESTIGATOR), "").await).await;
        assert_eq!(detail["custody_events"][0]["kind"], "collected");
        if count == 1 {
            assert_eq!(detail["observations"][0]["locator"], "page:1/line:1");
        } else {
            assert!(evidence["parse_detail"].is_string());
            assert_eq!(detail["observations"], json!([]));
        }
    }
}
