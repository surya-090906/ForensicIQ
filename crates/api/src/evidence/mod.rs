mod extract;
pub(crate) mod identifiers;
mod ocr;
mod parse;
pub(crate) mod search;
mod store;

pub(crate) fn contains_pattern(value: &str) -> String {
    let escaped = value
        .replace('\\', "\\\\")
        .replace('%', "\\%")
        .replace('_', "\\_");
    format!("%{escaped}%")
}

use axum::{
    Json,
    body::Bytes,
    extract::{Path as AxumPath, Query, State},
    http::{HeaderMap, StatusCode},
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::SqlitePool;
use uuid::Uuid;

pub use self::store::{EvidenceStore, FsEvidenceStore, HashFuture, StoreFuture};

use self::parse::{Format, ParseStatus, parse};
use crate::{Actor, AppState, DEMO_ORGANIZATION};

/// Evidence rows returned for one case listing.
const MAX_LISTED_EVIDENCE: i64 = 200;

#[derive(Serialize, sqlx::FromRow)]
pub(crate) struct Evidence {
    pub(crate) id: String,
    filename: String,
    media_type: String,
    size_bytes: i64,
    sha256: String,
    pub(crate) parse_status: String,
    pub(crate) parse_detail: Option<String>,
    ingested_by: String,
    created_at: String,
    observation_count: i64,
}

#[derive(Serialize, sqlx::FromRow)]
pub(crate) struct CustodyEvent {
    sequence: i64,
    kind: String,
    actor_id: String,
    detail: String,
    recorded_at: String,
}

#[derive(Serialize, sqlx::FromRow)]
pub(crate) struct Observation {
    id: String,
    locator: String,
    content: String,
    parser_version: String,
}

#[derive(Serialize)]
pub(crate) struct EvidenceDetail {
    #[serde(flatten)]
    evidence: Evidence,
    custody_events: Vec<CustodyEvent>,
    observations: Vec<Observation>,
}

#[derive(Deserialize)]
pub(crate) struct IngestQuery {
    filename: String,
}

struct NewEvidence<'a> {
    id: &'a str,
    case_id: &'a str,
    filename: &'a str,
    format: Format,
    body: &'a [u8],
    sha256: &'a str,
    storage_key: &'a str,
    parse_status: ParseStatus,
    parse_detail: Option<String>,
    drafts: Vec<parse::Draft>,
    idempotency_key: Option<&'a str>,
    replace_failed: bool,
}

enum PersistError {
    IdempotencyConflict,
    Audit(StatusCode),
    Database,
}

const EVIDENCE_COLUMNS: &str = "SELECT e.id, e.filename, e.media_type, e.size_bytes, e.sha256,
        e.parse_status, e.parse_detail, e.ingested_by, e.created_at,
        (SELECT COUNT(*) FROM observations o
         WHERE o.organization_id = e.organization_id
           AND o.case_id = e.case_id
           AND o.evidence_id = e.id) AS observation_count
    FROM evidence e";

pub(crate) async fn ingest_evidence(
    actor: Actor,
    State(state): State<AppState>,
    AxumPath(case_id): AxumPath<String>,
    Query(query): Query<IngestQuery>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<(StatusCode, Json<Evidence>), axum::response::ErrorResponse> {
    let case_id = Uuid::parse_str(&case_id)
        .map_err(|_| StatusCode::NOT_FOUND)?
        .to_string();
    require_member(&state.pool, &case_id, &actor).await?;

    ingest(
        &state,
        &actor,
        &case_id,
        query.filename.trim(),
        body,
        IngestKey::Header(&headers),
    )
    .await
}

pub(crate) enum IngestKey<'a> {
    Header(&'a HeaderMap),
    Auto { file_id: &'a str, key: &'a str },
}

pub(crate) async fn ingest(
    state: &AppState,
    actor: &Actor,
    case_id: &str,
    filename: &str,
    body: Bytes,
    key: IngestKey<'_>,
) -> Result<(StatusCode, Json<Evidence>), axum::response::ErrorResponse> {
    let format = validate_filename(filename)?;
    let auto = matches!(key, IngestKey::Auto { .. });
    let key = match key {
        IngestKey::Header(headers) => idempotency_key(headers)?,
        // Reserve a namespace that cannot be sent in an upload header.
        IngestKey::Auto { file_id, key } => Some(format!("\0{file_id}:{key}")),
    };
    let idempotency_key = key.as_deref();
    if body.is_empty() && !matches!(format, Format::Image(_)) {
        return Err(StatusCode::UNPROCESSABLE_ENTITY.into());
    }
    let sha256 = hex::encode(Sha256::digest(&body));

    let mut replace_failed = false;
    if let Some(key) = idempotency_key
        && let Some((stored_case, evidence_id, stored_filename, stored_sha256)) =
            find_idempotent(&state.pool, key).await?
    {
        if stored_case != case_id || stored_filename != filename || stored_sha256 != sha256 {
            return Err(StatusCode::CONFLICT.into());
        }
        let evidence = load_evidence(&state.pool, case_id, &evidence_id).await?;
        replace_failed = auto && evidence.parse_status == "failed";
        if !replace_failed {
            return Ok((StatusCode::OK, Json(evidence)));
        }
    }

    let (parse_status, parse_detail, drafts) = if let Format::Image(image) = format {
        ocr::parse_image(&ocr::Tesseract, image, &body).await
    } else if matches!(format, Format::Pdf) {
        let pdf = body.clone();
        tokio::task::spawn_blocking(move || parse::parse_pdf(&pdf))
            .await
            .unwrap_or_else(|_| {
                (
                    ParseStatus::Failed,
                    Some("PDF parsing task failed".to_owned()),
                    Vec::new(),
                )
            })
    } else {
        match std::str::from_utf8(&body) {
            Ok(text) => parse(format, text),
            Err(_) => (
                ParseStatus::Failed,
                Some("input is not valid UTF-8".to_owned()),
                Vec::new(),
            ),
        }
    };

    let evidence_id = Uuid::new_v4().to_string();
    let storage_key = format!("{DEMO_ORGANIZATION}/{case_id}/{evidence_id}");

    if state
        .store
        .put(storage_key.clone(), body.to_vec())
        .await
        .is_err()
    {
        return Err(StatusCode::SERVICE_UNAVAILABLE.into());
    }

    let new = NewEvidence {
        id: &evidence_id,
        case_id,
        filename,
        format,
        body: &body,
        sha256: &sha256,
        storage_key: &storage_key,
        parse_status,
        parse_detail,
        drafts,
        idempotency_key,
        replace_failed,
    };

    match persist(&state.pool, actor, &new).await {
        Ok(evidence) => Ok((StatusCode::CREATED, Json(evidence))),
        Err(PersistError::IdempotencyConflict) => {
            let _ = state.store.delete(storage_key.clone()).await;
            let Some(key) = idempotency_key else {
                return Err(StatusCode::INTERNAL_SERVER_ERROR.into());
            };
            let Some((stored_case, evidence_id, stored_filename, stored_sha256)) =
                find_idempotent(&state.pool, key).await?
            else {
                return Err(StatusCode::CONFLICT.into());
            };
            if stored_case != case_id || stored_filename != filename || stored_sha256 != sha256 {
                return Err(StatusCode::CONFLICT.into());
            }
            let evidence = load_evidence(&state.pool, case_id, &evidence_id).await?;
            Ok((StatusCode::OK, Json(evidence)))
        }
        Err(PersistError::Audit(status)) => {
            let _ = state.store.delete(storage_key.clone()).await;
            Err(status.into())
        }
        Err(PersistError::Database) => {
            let _ = state.store.delete(storage_key.clone()).await;
            Err(StatusCode::INTERNAL_SERVER_ERROR.into())
        }
    }
}

pub(crate) async fn list_evidence(
    actor: Actor,
    State(state): State<AppState>,
    AxumPath(case_id): AxumPath<String>,
) -> Result<Json<Vec<Evidence>>, StatusCode> {
    let case_id = Uuid::parse_str(&case_id)
        .map_err(|_| StatusCode::NOT_FOUND)?
        .to_string();
    require_member(&state.pool, &case_id, &actor).await?;
    let evidence = sqlx::query_as::<_, Evidence>(&format!(
        "{EVIDENCE_COLUMNS}
         WHERE e.organization_id = ? AND e.case_id = ?
         ORDER BY e.created_at DESC, e.id DESC
         LIMIT ?"
    ))
    .bind(DEMO_ORGANIZATION)
    .bind(&case_id)
    .bind(MAX_LISTED_EVIDENCE)
    .fetch_all(&state.pool)
    .await
    .map_err(database_error)?;
    Ok(Json(evidence))
}

pub(crate) async fn get_evidence(
    actor: Actor,
    State(state): State<AppState>,
    AxumPath((case_id, evidence_id)): AxumPath<(String, String)>,
) -> Result<Json<EvidenceDetail>, StatusCode> {
    let case_id = Uuid::parse_str(&case_id)
        .map_err(|_| StatusCode::NOT_FOUND)?
        .to_string();
    let evidence_id = Uuid::parse_str(&evidence_id).map_err(|_| StatusCode::NOT_FOUND)?;
    require_member(&state.pool, &case_id, &actor).await?;
    let evidence = load_evidence(&state.pool, &case_id, &evidence_id.to_string()).await?;
    let custody_events = sqlx::query_as::<_, CustodyEvent>(
        "SELECT sequence, kind, actor_id, detail, recorded_at FROM custody_events
         WHERE organization_id = ? AND case_id = ? AND evidence_id = ?
         ORDER BY sequence",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(&case_id)
    .bind(evidence_id.to_string())
    .fetch_all(&state.pool)
    .await
    .map_err(database_error)?;
    let observations = sqlx::query_as::<_, Observation>(
        "SELECT id, locator, content, parser_version FROM observations
         WHERE organization_id = ? AND case_id = ? AND evidence_id = ?
         ORDER BY position",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(&case_id)
    .bind(evidence_id.to_string())
    .fetch_all(&state.pool)
    .await
    .map_err(database_error)?;
    Ok(Json(EvidenceDetail {
        evidence,
        custody_events,
        observations,
    }))
}

pub(crate) async fn require_member<'e>(
    executor: impl sqlx::SqliteExecutor<'e>,
    case_id: &str,
    actor: &Actor,
) -> Result<(), StatusCode> {
    let found = sqlx::query_as::<_, (i64,)>(
        "SELECT 1 FROM cases c
         JOIN case_members m
           ON m.organization_id = c.organization_id AND m.case_id = c.id
         WHERE c.organization_id = ? AND c.id = ? AND m.actor_id = ?",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(case_id)
    .bind(actor.id())
    .fetch_optional(executor)
    .await
    .map_err(database_error)?;
    found.map(|_| ()).ok_or(StatusCode::NOT_FOUND)
}

async fn load_evidence(
    pool: &SqlitePool,
    case_id: &str,
    evidence_id: &str,
) -> Result<Evidence, StatusCode> {
    sqlx::query_as::<_, Evidence>(&format!(
        "{EVIDENCE_COLUMNS}
         WHERE e.organization_id = ? AND e.case_id = ? AND e.id = ?"
    ))
    .bind(DEMO_ORGANIZATION)
    .bind(case_id)
    .bind(evidence_id)
    .fetch_optional(pool)
    .await
    .map_err(database_error)?
    .ok_or(StatusCode::NOT_FOUND)
}

async fn find_idempotent(
    pool: &SqlitePool,
    key: &str,
) -> Result<Option<(String, String, String, String)>, StatusCode> {
    sqlx::query_as::<_, (String, String, String, String)>(
        "SELECT case_id, evidence_id, filename, sha256 FROM ingest_requests
         WHERE organization_id = ? AND idempotency_key = ?",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(key)
    .fetch_optional(pool)
    .await
    .map_err(database_error)
}

async fn persist(
    pool: &SqlitePool,
    actor: &Actor,
    new: &NewEvidence<'_>,
) -> Result<Evidence, PersistError> {
    let mut transaction = pool.begin().await.map_err(|_| PersistError::Database)?;
    sqlx::query(
        "INSERT INTO evidence
            (organization_id, case_id, id, filename, media_type, size_bytes, sha256,
             storage_key, parse_status, parse_detail, ingested_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(new.case_id)
    .bind(new.id)
    .bind(new.filename)
    .bind(new.format.media_type())
    .bind(new.body.len() as i64)
    .bind(new.sha256)
    .bind(new.storage_key)
    .bind(new.parse_status.as_str())
    .bind(new.parse_detail.as_deref())
    .bind(actor.id())
    .execute(&mut *transaction)
    .await
    .map_err(|_| PersistError::Database)?;

    sqlx::query(
        "INSERT INTO custody_events
            (organization_id, case_id, evidence_id, sequence, kind, actor_id, detail)
         VALUES (?, ?, ?, 1, 'collected', ?, ?)",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(new.case_id)
    .bind(new.id)
    .bind(actor.id())
    .bind(format!(
        "Original upload: {} ({} bytes, sha256 {})",
        new.filename,
        new.body.len(),
        new.sha256
    ))
    .execute(&mut *transaction)
    .await
    .map_err(|_| PersistError::Database)?;

    for (position, draft) in new.drafts.iter().enumerate() {
        let observation_id = Uuid::new_v4().to_string();
        sqlx::query(
            "INSERT INTO observations
                (organization_id, case_id, evidence_id, id, position, locator, content, parser_version)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(DEMO_ORGANIZATION)
        .bind(new.case_id)
        .bind(new.id)
        .bind(&observation_id)
        .bind(position as i64)
        .bind(&draft.locator)
        .bind(&draft.content)
        .bind(new.format.parser_version())
        .execute(&mut *transaction)
        .await
        .map_err(|_| PersistError::Database)?;

        for identifier in extract::extract(&draft.content) {
            sqlx::query(
                "INSERT INTO identifiers
                    (organization_id, case_id, id, evidence_id, observation_id, locator,
                     kind, raw, normalized, extractor_version)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'extract@1')",
            )
            .bind(DEMO_ORGANIZATION)
            .bind(new.case_id)
            .bind(Uuid::new_v4().to_string())
            .bind(new.id)
            .bind(&observation_id)
            .bind(&draft.locator)
            .bind(identifier.kind)
            .bind(identifier.raw)
            .bind(identifier.normalized)
            .execute(&mut *transaction)
            .await
            .map_err(|_| PersistError::Database)?;
        }
    }

    if let Some(key) = new.idempotency_key {
        if new.replace_failed {
            sqlx::query(
                "DELETE FROM ingest_requests
                 WHERE organization_id = ? AND idempotency_key = ?
                   AND EXISTS (
                       SELECT 1 FROM evidence e
                       WHERE (e.organization_id, e.case_id, e.id) =
                             (ingest_requests.organization_id, ingest_requests.case_id,
                              ingest_requests.evidence_id)
                         AND e.parse_status = 'failed'
                   )",
            )
            .bind(DEMO_ORGANIZATION)
            .bind(key)
            .execute(&mut *transaction)
            .await
            .map_err(|_| PersistError::Database)?;
        }
        let inserted = sqlx::query(
            "INSERT INTO ingest_requests
                (organization_id, idempotency_key, case_id, evidence_id, filename, sha256)
             VALUES (?, ?, ?, ?, ?, ?)",
        )
        .bind(DEMO_ORGANIZATION)
        .bind(key)
        .bind(new.case_id)
        .bind(new.id)
        .bind(new.filename)
        .bind(new.sha256)
        .execute(&mut *transaction)
        .await;
        if let Err(error) = inserted {
            return match error {
                sqlx::Error::Database(database) if database.is_unique_violation() => {
                    Err(PersistError::IdempotencyConflict)
                }
                _ => Err(PersistError::Database),
            };
        }
    }

    let evidence = sqlx::query_as::<_, Evidence>(&format!(
        "{EVIDENCE_COLUMNS}
         WHERE e.organization_id = ? AND e.case_id = ? AND e.id = ?"
    ))
    .bind(DEMO_ORGANIZATION)
    .bind(new.case_id)
    .bind(new.id)
    .fetch_optional(&mut *transaction)
    .await
    .map_err(|_| PersistError::Database)?
    .ok_or(PersistError::Database)?;

    crate::audit::record(
        &mut transaction,
        new.case_id,
        actor.id(),
        "evidence.ingested",
        "evidence",
        new.id,
        &format!("sha256={}", new.sha256),
    )
    .await
    .map_err(PersistError::Audit)?;
    transaction
        .commit()
        .await
        .map_err(|_| PersistError::Database)?;
    Ok(evidence)
}

fn validate_filename(filename: &str) -> Result<Format, (StatusCode, &'static str)> {
    format_from_filename(filename).map_err(|status| {
        (
            status,
            "Use a valid filename ending in .csv, .tsv, .txt, .log, .md, .json, .pdf, .png, .jpg, or .jpeg",
        )
    })
}

pub(crate) fn supports_filename(filename: &str) -> bool {
    format_from_filename(filename).is_ok()
}

pub(crate) fn format_from_filename(filename: &str) -> Result<Format, StatusCode> {
    if filename.is_empty()
        || filename.chars().count() > 120
        || filename
            .chars()
            .any(|character| character.is_control() || character == '/' || character == '\\')
    {
        return Err(StatusCode::UNPROCESSABLE_ENTITY);
    }
    let extension = filename
        .rsplit_once('.')
        .map(|(_, extension)| extension.to_ascii_lowercase());
    match extension.as_deref() {
        Some("csv") => Ok(Format::Csv),
        Some("json") => Ok(Format::Json),
        Some("txt" | "log" | "md") => Ok(Format::Text),
        Some("tsv") => Ok(Format::Tsv),
        Some("pdf") => Ok(Format::Pdf),
        Some("png") => Ok(Format::Image(ocr::ImageFormat::Png)),
        Some("jpg" | "jpeg") => Ok(Format::Image(ocr::ImageFormat::Jpeg)),
        _ => Err(StatusCode::UNPROCESSABLE_ENTITY),
    }
}

fn idempotency_key(headers: &HeaderMap) -> Result<Option<String>, StatusCode> {
    let Some(value) = headers.get("idempotency-key") else {
        return Ok(None);
    };
    let value = value
        .to_str()
        .map_err(|_| StatusCode::UNPROCESSABLE_ENTITY)?
        .trim();
    if value.is_empty() || value.chars().count() > 200 || value.chars().any(char::is_control) {
        return Err(StatusCode::UNPROCESSABLE_ENTITY);
    }
    Ok(Some(value.to_owned()))
}

fn database_error(_: sqlx::Error) -> StatusCode {
    StatusCode::INTERNAL_SERVER_ERROR
}
