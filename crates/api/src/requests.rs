use axum::{
    Json,
    extract::{Path, State, rejection::JsonRejection},
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::{Value, json};
use sqlx::SqliteConnection;
use uuid::Uuid;

use crate::{
    Actor, AppState, DEMO_ORGANIZATION, audit, database_error,
    evidence::require_member,
    tasks::{deadline_utc, scoped_id},
};

const COLUMNS: &str = "id, recipient_kind, recipient_name, purpose, legal_authority, scope,
    due_at, status, created_by, approved_by, decision_reason, created_at, updated_at";
const CLOCK: &str = "SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
const INVALID: StatusCode = StatusCode::UNPROCESSABLE_ENTITY;
const SIMULATED: &str = "simulated: nothing was sent";

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct CreateRequest {
    recipient_kind: String,
    recipient_name: String,
    purpose: String,
    legal_authority: String,
    scope: String,
    due_at: String,
}

#[derive(Serialize, sqlx::FromRow)]
pub(crate) struct EvidenceRequest {
    id: String,
    recipient_kind: String,
    recipient_name: String,
    purpose: String,
    legal_authority: String,
    scope: String,
    due_at: String,
    status: String,
    created_by: String,
    approved_by: Option<String>,
    decision_reason: Option<String>,
    created_at: String,
    updated_at: String,
    #[sqlx(skip)]
    overdue: bool,
}

impl EvidenceRequest {
    fn set_overdue(&mut self, now: &str) {
        self.overdue = !matches!(self.status.as_str(), "rejected" | "responded" | "closed")
            && deadline_utc(&self.due_at).is_some_and(|due| due.trim_end_matches('Z') < now);
    }
}

#[derive(Serialize, sqlx::FromRow)]
struct Event {
    sequence: i64,
    kind: String,
    actor_id: String,
    detail: String,
    created_at: String,
}

#[derive(Serialize)]
pub(crate) struct RequestDetail {
    #[serde(flatten)]
    request: EvidenceRequest,
    events: Vec<Event>,
}

#[derive(Serialize)]
pub(crate) struct RequestList {
    items: Vec<EvidenceRequest>,
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Decision {
    Approve,
    Reject,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Review {
    decision: Decision,
    reason: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Note {
    note: String,
}

fn required_text(raw: &str, limit: usize) -> Result<&str, StatusCode> {
    let text = raw.trim();
    if text.is_empty() || text.contains('\0') || text.chars().count() > limit {
        return Err(INVALID);
    }
    Ok(text)
}

async fn now(db: &mut SqliteConnection) -> Result<String, StatusCode> {
    let raw: String = sqlx::query_scalar(CLOCK)
        .fetch_one(db)
        .await
        .map_err(database_error)?;
    deadline_utc(&raw).ok_or(StatusCode::INTERNAL_SERVER_ERROR)
}

async fn load(
    db: &mut SqliteConnection,
    case_id: &str,
    id: &str,
) -> Result<EvidenceRequest, StatusCode> {
    sqlx::query_as(&format!(
        "SELECT {COLUMNS} FROM evidence_requests WHERE organization_id = ? AND case_id = ? AND id = ?"
    ))
    .bind(DEMO_ORGANIZATION)
    .bind(case_id)
    .bind(id)
    .fetch_optional(db)
    .await
    .map_err(database_error)?
    .ok_or(StatusCode::NOT_FOUND)
}

async fn record(
    db: &mut SqliteConnection,
    case_id: &str,
    id: &str,
    actor: &Actor,
    kind: &str,
    detail: &str,
) -> Result<(), StatusCode> {
    sqlx::query(
        "INSERT INTO request_events (organization_id, case_id, request_id, sequence, kind, actor_id, detail)
         SELECT ?1, ?2, ?3, COALESCE(MAX(sequence), 0) + 1, ?4, ?5, ?6
         FROM request_events WHERE organization_id = ?1 AND case_id = ?2 AND request_id = ?3",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(case_id)
    .bind(id)
    .bind(kind)
    .bind(actor.id())
    .bind(detail)
    .execute(&mut *db)
    .await
    .map_err(database_error)?;
    audit::record(
        db,
        case_id,
        actor.id(),
        &format!("request.{kind}"),
        "request",
        id,
        detail,
    )
    .await
}

pub(crate) async fn create(
    actor: Actor,
    State(state): State<AppState>,
    Path(case_id): Path<String>,
    input: Result<Json<CreateRequest>, JsonRejection>,
) -> Result<(StatusCode, Json<EvidenceRequest>), StatusCode> {
    let case_id = scoped_id(&case_id)?;
    let mut tx = state
        .pool
        .begin_with("BEGIN IMMEDIATE")
        .await
        .map_err(database_error)?;
    require_member(&mut *tx, &case_id, &actor).await?;
    if !matches!(actor, Actor::Investigator) {
        return Err(StatusCode::FORBIDDEN);
    }
    let Json(input) = input.map_err(|error| error.status())?;
    if !matches!(
        input.recipient_kind.as_str(),
        "bank" | "telecom" | "platform" | "other"
    ) {
        return Err(INVALID);
    }
    let due = deadline_utc(&input.due_at).ok_or(INVALID)?;
    if due.trim_end_matches('Z') <= now(&mut tx).await?.trim_end_matches('Z') {
        return Err(INVALID);
    }

    let request: EvidenceRequest = sqlx::query_as(&format!(
        "INSERT INTO evidence_requests (organization_id, case_id, id, recipient_kind,
                recipient_name, purpose, legal_authority, scope, due_at, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING {COLUMNS}"
    ))
    .bind(DEMO_ORGANIZATION)
    .bind(&case_id)
    .bind(Uuid::new_v4().to_string())
    .bind(input.recipient_kind)
    .bind(required_text(&input.recipient_name, 200)?)
    .bind(required_text(&input.purpose, 1000)?)
    .bind(required_text(&input.legal_authority, 500)?)
    .bind(required_text(&input.scope, 1000)?)
    .bind(due)
    .bind(actor.id())
    .fetch_one(&mut *tx)
    .await
    .map_err(database_error)?;
    record(&mut tx, &case_id, &request.id, &actor, "created", "").await?;
    tx.commit().await.map_err(database_error)?;
    Ok((StatusCode::CREATED, Json(request)))
}

fn payload<T: DeserializeOwned>(
    input: Result<Json<Value>, JsonRejection>,
) -> Result<T, StatusCode> {
    let Json(value) = input.map_err(|error| error.status())?;
    serde_json::from_value(value).map_err(|_| INVALID)
}

pub(crate) async fn transition(
    actor: Actor,
    State(state): State<AppState>,
    Path((case_id, id, action)): Path<(String, String, String)>,
    input: Result<Json<Value>, JsonRejection>,
) -> Result<Response, StatusCode> {
    let case_id = scoped_id(&case_id)?;
    let id = scoped_id(&id)?;
    let mut tx = state
        .pool
        .begin_with("BEGIN IMMEDIATE")
        .await
        .map_err(database_error)?;
    require_member(&mut *tx, &case_id, &actor).await?;
    let request = load(&mut tx, &case_id, &id).await?;
    let allowed = match action.as_str() {
        "decision" => matches!(actor, Actor::Reviewer) && request.created_by != actor.id(),
        "submit" => request.created_by == actor.id(),
        "mock-send" | "acknowledge" | "response" | "close" => matches!(actor, Actor::Investigator),
        _ => return Err(StatusCode::NOT_FOUND),
    };
    if !allowed {
        return Err(StatusCode::FORBIDDEN);
    }

    let mut reason = None;
    let mut approved_by = None;
    let (status, kind, detail) = match (action.as_str(), request.status.as_str()) {
        ("submit", "draft") => {
            required_text(&request.legal_authority, 500)?;
            ("pending_approval", "submitted", String::new())
        }
        ("decision", "pending_approval") => {
            let review: Review = payload(input)?;
            let detail = required_text(&review.reason, 500)?.to_owned();
            reason = Some(detail.clone());
            match review.decision {
                Decision::Approve => {
                    approved_by = Some(actor.id());
                    ("approved", "approved", detail)
                }
                Decision::Reject => ("rejected", "rejected", detail),
            }
        }
        ("mock-send", "approved") if request.approved_by.is_some() => {
            required_text(&request.legal_authority, 500)?;
            ("sent_mock", "sent_mock", SIMULATED.to_owned())
        }
        ("acknowledge", "sent_mock") | ("response", "acknowledged") => {
            let note: Note = payload(input)?;
            let detail = required_text(&note.note, 2000)?.to_owned();
            if action == "acknowledge" {
                ("acknowledged", "acknowledged", detail)
            } else {
                ("responded", "responded", detail)
            }
        }
        ("close", "responded") => ("closed", "closed", String::new()),
        _ => return Err(StatusCode::CONFLICT),
    };
    sqlx::query(
        "UPDATE evidence_requests SET status = ?, approved_by = COALESCE(?, approved_by),
             decision_reason = COALESCE(?, decision_reason),
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE organization_id = ? AND case_id = ? AND id = ?",
    )
    .bind(status)
    .bind(approved_by)
    .bind(reason)
    .bind(DEMO_ORGANIZATION)
    .bind(&case_id)
    .bind(&id)
    .execute(&mut *tx)
    .await
    .map_err(database_error)?;
    record(&mut tx, &case_id, &id, &actor, kind, &detail).await?;
    tx.commit().await.map_err(database_error)?;
    if action == "mock-send" {
        Ok(Json(json!({"message": SIMULATED})).into_response())
    } else {
        Ok(StatusCode::NO_CONTENT.into_response())
    }
}

pub(crate) async fn list(
    actor: Actor,
    State(state): State<AppState>,
    Path(case_id): Path<String>,
) -> Result<Json<RequestList>, StatusCode> {
    let case_id = scoped_id(&case_id)?;
    let mut tx = state.pool.begin().await.map_err(database_error)?;
    require_member(&mut *tx, &case_id, &actor).await?;
    let now = now(&mut tx).await?;
    let mut items: Vec<EvidenceRequest> = sqlx::query_as(&format!(
        "SELECT {COLUMNS} FROM evidence_requests WHERE organization_id = ? AND case_id = ?
         ORDER BY created_at, id"
    ))
    .bind(DEMO_ORGANIZATION)
    .bind(&case_id)
    .fetch_all(&mut *tx)
    .await
    .map_err(database_error)?;
    for item in &mut items {
        item.set_overdue(now.trim_end_matches('Z'));
    }
    tx.commit().await.map_err(database_error)?;
    Ok(Json(RequestList { items }))
}

pub(crate) async fn get(
    actor: Actor,
    State(state): State<AppState>,
    Path((case_id, id)): Path<(String, String)>,
) -> Result<Json<RequestDetail>, StatusCode> {
    let case_id = scoped_id(&case_id)?;
    let id = scoped_id(&id)?;
    let mut tx = state.pool.begin().await.map_err(database_error)?;
    require_member(&mut *tx, &case_id, &actor).await?;
    let mut request = load(&mut tx, &case_id, &id).await?;
    request.set_overdue(now(&mut tx).await?.trim_end_matches('Z'));
    let events = sqlx::query_as(
        "SELECT sequence, kind, actor_id, detail, created_at FROM request_events
         WHERE organization_id = ? AND case_id = ? AND request_id = ? ORDER BY sequence",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(&case_id)
    .bind(&id)
    .fetch_all(&mut *tx)
    .await
    .map_err(database_error)?;
    tx.commit().await.map_err(database_error)?;
    Ok(Json(RequestDetail { request, events }))
}
