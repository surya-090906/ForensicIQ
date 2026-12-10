use std::path::PathBuf;

use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Request, StatusCode, header},
    response::Response,
};
use forensiciq_api::{AppState, DemoCredentials, FsEvidenceStore, app, migrate};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::{SqlitePool, sqlite::SqlitePoolOptions};
use tower::ServiceExt;
use uuid::Uuid;

const INVESTIGATOR: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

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

impl Fixture {
    async fn new() -> Self {
        let root = std::env::temp_dir().join(format!("forensiciq-manifest-{}", Uuid::new_v4()));
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        migrate(&pool).await.unwrap();
        let credentials = DemoCredentials::new(INVESTIGATOR.into()).unwrap();
        let app = app(AppState::new_with_store(
            pool.clone(),
            credentials,
            std::sync::Arc::new(FsEvidenceStore::new(&root)),
        ));
        Self { app, pool, root }
    }

    async fn request(&self, method: &str, path: &str, token: &str, body: &str) -> Response {
        self.app
            .clone()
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

    async fn create_case(&self) -> String {
        let response = self
            .request(
                "POST",
                "/api/v1/cases",
                INVESTIGATOR,
                r#"{"title":"Synthetic intake","purpose":"Test evidence integrity"}"#,
            )
            .await;
        format!(
            "/api/v1/cases/{}",
            payload(response, StatusCode::CREATED).await["id"]
                .as_str()
                .unwrap()
        )
    }

    async fn ingest(&self, case: &str, filename: &str) -> Value {
        let response = self
            .request(
                "POST",
                &format!("{case}/evidence?filename={filename}"),
                INVESTIGATOR,
                "alpha\nbeta\n",
            )
            .await;
        payload(response, StatusCode::CREATED).await
    }
}

async fn payload(response: Response, status: StatusCode) -> Value {
    assert_eq!(response.status(), status);
    assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
    serde_json::from_slice(&to_bytes(response.into_body(), 65536).await.unwrap()).unwrap()
}

fn recompute(items: &[Value]) -> String {
    let mut canonical = String::new();
    for item in items {
        let mut fields = Vec::new();
        for name in [
            "id",
            "filename",
            "media_type",
            "size_bytes",
            "sha256",
            "custody_event_count",
        ] {
            let value = &item[name];
            fields.push(
                value
                    .as_str()
                    .map_or_else(|| value.to_string(), str::to_owned),
            );
        }
        let versions = item["parser_versions"].as_array().unwrap();
        fields.push(versions.len().to_string());
        fields.extend(
            versions
                .iter()
                .map(|version| version.as_str().unwrap().to_owned()),
        );
        fields.push(item["integrity"].as_str().unwrap().to_owned());
        for field in fields {
            canonical.push_str(&format!("{}:{field}", field.len()));
        }
    }
    hex::encode(Sha256::digest(canonical.as_bytes()))
}

#[tokio::test]
async fn manifest_is_ordered_recomputable_and_scoped() {
    let fixture = Fixture::new().await;
    let case = fixture.create_case().await;
    let path = format!("{case}/manifest");
    let empty = payload(
        fixture.request("GET", &path, INVESTIGATOR, "").await,
        StatusCode::OK,
    )
    .await;
    assert_eq!(empty["items"], json!([]));
    assert_eq!(empty["all_verified"], true);
    assert_eq!(empty["manifest_sha256"], recompute(&[]));

    let first = fixture.ingest(&case, "first.txt").await;
    let second = fixture.ingest(&case, "caf%C3%A9.txt").await;
    sqlx::query(
        "UPDATE evidence SET created_at = CASE WHEN id = ? THEN '2026-01-01T00:00:00.000Z'
          ELSE '2026-01-02T00:00:00.000Z' END WHERE id IN (?, ?)",
    )
    .bind(second["id"].as_str().unwrap())
    .bind(second["id"].as_str().unwrap())
    .bind(first["id"].as_str().unwrap())
    .execute(&fixture.pool)
    .await
    .unwrap();
    let other_case = fixture.create_case().await;
    fixture.ingest(&other_case, "other.txt").await;
    sqlx::query(
        "DELETE FROM case_members WHERE organization_id = 'forensiciq-demo' AND case_id = ?",
    )
    .bind(case.rsplit('/').next().unwrap())
    .execute(&fixture.pool)
    .await
    .unwrap();
    assert_eq!(
        fixture
            .request("GET", &path, INVESTIGATOR, "")
            .await
            .status(),
        StatusCode::NOT_FOUND
    );
    let draft = format!(
        "{case}/evidence/{}/certificate-draft",
        first["id"].as_str().unwrap()
    );
    assert_eq!(
        fixture
            .request("POST", &draft, INVESTIGATOR, "")
            .await
            .status(),
        StatusCode::NOT_FOUND
    );
    sqlx::query(
        "INSERT INTO case_members (organization_id, case_id, actor_id)
                 VALUES ('forensiciq-demo', ?, 'demo-investigator')",
    )
    .bind(case.rsplit('/').next().unwrap())
    .execute(&fixture.pool)
    .await
    .unwrap();

    let manifest = payload(
        fixture.request("GET", &path, INVESTIGATOR, "").await,
        StatusCode::OK,
    )
    .await;
    let items = manifest["items"].as_array().unwrap();
    assert_eq!(items.len(), 2);
    assert_eq!(items[0]["filename"], "café.txt");
    for (item, upload) in items.iter().zip([second, first]) {
        assert_eq!(
            *item,
            json!({
                "id": upload["id"], "filename": upload["filename"], "media_type": "text/plain",
                "size_bytes": 11, "sha256": upload["sha256"], "custody_event_count": 1,
                "parser_versions": ["text@1"], "integrity": "verified",
            })
        );
    }
    assert_eq!(manifest["all_verified"], true);
    assert_eq!(manifest["manifest_sha256"], recompute(items));
    let generated_at = manifest["generated_at"].as_str().unwrap();
    assert!(generated_at.contains('T') && generated_at.ends_with('Z'));
    assert_eq!(
        manifest["audit"],
        json!({"last_sequence": 3, "chain_valid": true})
    );

    let evidence_id = items[0]["id"].as_str().unwrap();
    let cross_case = format!("{other_case}/evidence/{evidence_id}/certificate-draft");
    assert_eq!(
        fixture
            .request("POST", &cross_case, INVESTIGATOR, "")
            .await
            .status(),
        StatusCode::NOT_FOUND
    );
}

#[tokio::test]
async fn certificate_draft_uses_custody_and_appends_audit() {
    let fixture = Fixture::new().await;
    let case = fixture.create_case().await;
    let evidence = fixture.ingest(&case, "notes.txt").await;
    let id = evidence["id"].as_str().unwrap();
    let original = payload(
        fixture
            .request("GET", &format!("{case}/evidence/{id}"), INVESTIGATOR, "")
            .await,
        StatusCode::OK,
    )
    .await;
    let collected_at = &original["custody_events"][0]["recorded_at"];
    let path = format!("{case}/evidence/{id}/certificate-draft");
    let draft = payload(
        fixture.request("POST", &path, INVESTIGATOR, "").await,
        StatusCode::OK,
    )
    .await;
    assert_eq!(
        draft,
        json!({
            "draft": true, "status": "draft_not_issued",
            "part_a": {
                "description_of_record": "notes.txt (text/plain, 11 bytes)",
                "hash_algorithm": "SHA-256", "hash_value": evidence["sha256"],
                "collected_at": collected_at, "collected_by": "demo-investigator",
                "custody_events": [{
                    "sequence": 1, "kind": "collected", "actor_id": "demo-investigator",
                    "recorded_at": collected_at,
                }],
                "source_notes": "Synthetic or authorized evidence only",
            },
            "part_b": {"status": "to_be_completed_by_authorized_expert", "fields": []},
            "notices": [
                "This is a drafting aid. It is not a certificate and has not been signed.",
                "Section 63(4) BSA certificates require completion by authorized persons; legal review is required.",
                "ForensicIQ does not certify admissibility.",
            ],
        })
    );
    let audit = payload(
        fixture
            .request("GET", &format!("{case}/audit"), INVESTIGATOR, "")
            .await,
        StatusCode::OK,
    )
    .await;
    let events = audit["events"].as_array().unwrap();
    assert_eq!(events.len(), 3);
    assert_eq!(events[2]["action"], "certificate.draft_generated");
    assert_eq!(events[2]["target_id"], id);
    assert_eq!(
        events[2]["detail"],
        format!("sha256={}", evidence["sha256"].as_str().unwrap())
    );
}

#[tokio::test]
async fn changed_oversized_and_missing_bytes_cannot_produce_drafts() {
    let fixture = Fixture::new().await;
    let case = fixture.create_case().await;
    let evidence = fixture.ingest(&case, "notes.txt").await;
    let id = evidence["id"].as_str().unwrap();
    let stored = fixture
        .root
        .join("forensiciq-demo")
        .join(case.rsplit('/').next().unwrap())
        .join(id);
    let manifest_path = format!("{case}/manifest");
    let draft_path = format!("{case}/evidence/{id}/certificate-draft");
    for contents in [
        Some(vec![b'x'; 11]),
        Some(vec![b'x'; 2 * 1024 * 1024 + 1]),
        None,
    ] {
        let expected = if let Some(contents) = contents {
            std::fs::write(&stored, contents).unwrap();
            "mismatch"
        } else {
            std::fs::remove_file(&stored).unwrap();
            "missing"
        };
        let manifest = payload(
            fixture
                .request("GET", &manifest_path, INVESTIGATOR, "")
                .await,
            StatusCode::OK,
        )
        .await;
        assert_eq!(manifest["items"][0]["integrity"], expected);
        assert_eq!(manifest["items"][0]["sha256"], evidence["sha256"]);
        assert_eq!(manifest["all_verified"], false);
        assert_eq!(manifest["audit"]["last_sequence"], 2);
        assert_eq!(
            manifest["manifest_sha256"],
            recompute(manifest["items"].as_array().unwrap())
        );
        let conflict = payload(
            fixture.request("POST", &draft_path, INVESTIGATOR, "").await,
            StatusCode::CONFLICT,
        )
        .await;
        assert_eq!(conflict, json!({"integrity": expected}));
    }
    let audit = payload(
        fixture
            .request("GET", &format!("{case}/audit"), INVESTIGATOR, "")
            .await,
        StatusCode::OK,
    )
    .await;
    assert_eq!(audit["events"].as_array().unwrap().len(), 2);
}
