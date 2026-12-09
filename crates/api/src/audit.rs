use axum::{
    Json,
    extract::{Path, Query, State, rejection::QueryRejection},
    http::StatusCode,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::SqliteConnection;
use uuid::Uuid;

use crate::{Actor, AppState, DEMO_ORGANIZATION, database_error, evidence::require_member};

const GENESIS: &str = "0000000000000000000000000000000000000000000000000000000000000000";
const EVENTS: &str = "SELECT id, sequence, actor_id, action, target_kind, target_id, detail,
        request_id, previous_hash, event_hash, created_at
    FROM audit_events WHERE organization_id = ? AND case_id = ?";

#[derive(Serialize, sqlx::FromRow)]
struct Event {
    id: String,
    sequence: i64,
    actor_id: String,
    action: String,
    target_kind: String,
    target_id: String,
    detail: String,
    request_id: Option<String>,
    previous_hash: String,
    event_hash: String,
    created_at: String,
}

impl Event {
    fn hash(&self) -> String {
        let mut hash = Sha256::new();
        // Each UTF-8 field is prefixed by its decimal byte length and a colon.
        for (index, field) in [
            self.previous_hash.as_str(),
            &self.sequence.to_string(),
            &self.actor_id,
            &self.action,
            &self.target_kind,
            &self.target_id,
            &self.detail,
            &self.created_at,
        ]
        .into_iter()
        .enumerate()
        {
            if index > 0 {
                hash.update(b"|");
            }
            hash.update(field.len().to_string());
            hash.update(b":");
            hash.update(field.as_bytes());
        }
        hex::encode(hash.finalize())
    }
}

pub(crate) async fn record(
    tx: &mut SqliteConnection,
    case_id: &str,
    actor_id: &str,
    action: &str,
    target_kind: &str,
    target_id: &str,
    detail: &str,
) -> Result<(), StatusCode> {
    // Callers already hold SQLite's writer lock before reading the audit tail.
    let (previous_sequence, previous_hash) = sqlx::query_as::<_, (i64, String)>(
        "SELECT sequence, event_hash FROM audit_events
         WHERE organization_id = ? AND case_id = ? ORDER BY sequence DESC LIMIT 1",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(case_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(database_error)?
    .unwrap_or_else(|| (0, GENESIS.to_owned()));
    let mut event = Event {
        id: Uuid::new_v4().to_string(),
        sequence: previous_sequence
            .checked_add(1)
            .ok_or(StatusCode::SERVICE_UNAVAILABLE)?,
        actor_id: actor_id.to_owned(),
        action: action.to_owned(),
        target_kind: target_kind.to_owned(),
        target_id: target_id.to_owned(),
        detail: detail.to_owned(),
        request_id: None,
        previous_hash,
        event_hash: String::new(),
        created_at: sqlx::query_scalar("SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now')")
            .fetch_one(&mut *tx)
            .await
            .map_err(database_error)?,
    };
    event.event_hash = event.hash();
    sqlx::query(
        "INSERT INTO audit_events
             (organization_id, case_id, sequence, id, actor_id, action, target_kind,
              target_id, detail, request_id, previous_hash, event_hash, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(case_id)
    .bind(event.sequence)
    .bind(event.id)
    .bind(event.actor_id)
    .bind(event.action)
    .bind(event.target_kind)
    .bind(event.target_id)
    .bind(event.detail)
    .bind(event.request_id)
    .bind(event.previous_hash)
    .bind(event.event_hash)
    .bind(event.created_at)
    .execute(tx)
    .await
    .map_err(|error| match error.as_database_error() {
        Some(db) if db.is_unique_violation() || db.message() == "audit sequence already exists" => {
            StatusCode::SERVICE_UNAVAILABLE
        }
        _ => database_error(error),
    })?;
    Ok(())
}

#[derive(Deserialize)]
pub(crate) struct PageQuery {
    after: Option<i64>,
    limit: Option<i64>,
}

#[derive(Serialize)]
pub(crate) struct AuditPage {
    events: Vec<Event>,
    next_after: Option<i64>,
}

pub(crate) async fn list(
    actor: Actor,
    State(state): State<AppState>,
    Path(case_id): Path<String>,
    query: Result<Query<PageQuery>, QueryRejection>,
) -> Result<Json<AuditPage>, StatusCode> {
    let case_id = Uuid::parse_str(&case_id)
        .map_err(|_| StatusCode::NOT_FOUND)?
        .to_string();
    require_member(&state.pool, &case_id, &actor).await?;
    let Query(query) = query.map_err(|_| StatusCode::BAD_REQUEST)?;
    let after = query.after.unwrap_or(0);
    let limit = query.limit.unwrap_or(50);
    if after < 0 || !(1..=200).contains(&limit) {
        return Err(StatusCode::BAD_REQUEST);
    }
    let mut events = sqlx::query_as::<_, Event>(&format!(
        "{EVENTS} AND sequence > ? ORDER BY sequence LIMIT ?"
    ))
    .bind(DEMO_ORGANIZATION)
    .bind(&case_id)
    .bind(after)
    .bind(limit + 1)
    .fetch_all(&state.pool)
    .await
    .map_err(database_error)?;
    let next_after = if events.len() > limit as usize {
        events.pop();
        events.last().map(|event| event.sequence)
    } else {
        None
    };
    Ok(Json(AuditPage { events, next_after }))
}

pub(crate) async fn verify(
    actor: Actor,
    State(state): State<AppState>,
    Path(case_id): Path<String>,
) -> Result<Json<serde_json::Value>, StatusCode> {
    let case_id = Uuid::parse_str(&case_id)
        .map_err(|_| StatusCode::NOT_FOUND)?
        .to_string();
    require_member(&state.pool, &case_id, &actor).await?;
    let mut db = state.pool.acquire().await.map_err(database_error)?;
    let verification = verify_chain(&mut db, &case_id).await?;
    Ok(Json(match verification.failure {
        Some((sequence, reason)) => serde_json::json!({
            "valid": false, "first_invalid_sequence": sequence, "reason": reason
        }),
        None => serde_json::json!({ "valid": true, "events": verification.events }),
    }))
}

pub(crate) struct Verification {
    pub(crate) last_sequence: i64,
    pub(crate) failure: Option<(i64, &'static str)>,
    events: usize,
}

pub(crate) async fn verify_chain(
    db: &mut SqliteConnection,
    case_id: &str,
) -> Result<Verification, StatusCode> {
    let events = sqlx::query_as::<_, Event>(&format!("{EVENTS} ORDER BY sequence"))
        .bind(DEMO_ORGANIZATION)
        .bind(case_id)
        .fetch_all(db)
        .await
        .map_err(database_error)?;
    let mut result = Verification {
        last_sequence: events.last().map_or(0, |event| event.sequence),
        events: events.len(),
        failure: None,
    };
    let mut previous_hash = GENESIS;
    for (index, event) in events.iter().enumerate() {
        let sequence = index as i64 + 1;
        let reason = if event.sequence != sequence {
            "sequence gap"
        } else if event.previous_hash != previous_hash {
            "previous hash mismatch"
        } else if event.event_hash != event.hash() {
            "event hash mismatch"
        } else {
            previous_hash = &event.event_hash;
            continue;
        };
        result.failure = Some((sequence, reason));
        break;
    }
    Ok(result)
}
