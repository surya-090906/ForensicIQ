use axum::{
    Json,
    extract::{Path, State, rejection::JsonRejection},
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use uuid::Uuid;

use crate::{
    Actor, AppState, DEMO_ORGANIZATION, audit, database_error, evidence::require_member,
    insert_case, tasks::scoped_id,
};

const INVALID: StatusCode = StatusCode::UNPROCESSABLE_ENTITY;
const OFFICIAL_SUBMISSION: &str = "not confirmed by this system";
const GUIDANCE: &str = "If money was lost, call 1930 immediately and file at cybercrime.gov.in - ForensicIQ does not file official reports";
const COLUMNS: &str = "id, language, summary, incident_at_text, amount_minor, currency,
    external_reference, status, linked_case_id, created_at, updated_at";

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct CreateComplaint {
    language: String,
    summary: String,
    incident_at_text: Option<String>,
    amount_minor: Option<i64>,
    currency: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct SubmitComplaint {
    external_reference: Option<String>,
}

#[derive(Serialize, sqlx::FromRow)]
struct Complaint {
    id: String,
    language: String,
    summary: String,
    incident_at_text: Option<String>,
    amount_minor: Option<i64>,
    currency: Option<String>,
    external_reference: Option<String>,
    status: String,
    linked_case_id: Option<String>,
    created_at: String,
    updated_at: String,
}

#[derive(Serialize)]
pub(crate) struct ComplaintView {
    #[serde(flatten)]
    complaint: Complaint,
    official_submission: &'static str,
    external_reference_status: Option<&'static str>,
}

impl From<Complaint> for ComplaintView {
    fn from(complaint: Complaint) -> Self {
        let external_reference_status = complaint
            .external_reference
            .as_ref()
            .map(|_| "unverified, supplied by complainant");
        Self {
            complaint,
            official_submission: OFFICIAL_SUBMISSION,
            external_reference_status,
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct CreateUpdate {
    complaint_id: String,
    message: String,
    language: String,
}

#[derive(Serialize, sqlx::FromRow)]
struct Update {
    id: String,
    message: String,
    language: String,
    created_at: String,
}

#[derive(Serialize)]
pub(crate) struct ComplaintDetail {
    #[serde(flatten)]
    view: ComplaintView,
    updates: Vec<Update>,
    guidance: Vec<Value>,
}

fn valid_language(language: &str) -> bool {
    matches!(
        language,
        "en" | "hi" | "ta" | "te" | "kn" | "ml" | "bn" | "mr"
    )
}

fn valid_text(text: &str, limit: usize) -> bool {
    !text.trim().is_empty()
        && text.chars().count() <= limit
        && !text
            .chars()
            .any(|ch| ch.is_control() && !matches!(ch, '\n' | '\r' | '\t'))
}

fn valid_update(message: &str) -> bool {
    valid_text(message, 1000)
        && !message.contains('@')
        && !message
            .split(|ch: char| !ch.is_ascii_digit())
            .any(|digits| digits.len() >= 7)
}

fn guidance(language: &str) -> Vec<Value> {
    let mut entries = vec![json!({"language": "en", "message": GUIDANCE})];
    if language == "hi" {
        entries.push(json!({
            "language": "hi",
            "message": "यदि पैसे का नुकसान हुआ है, तो तुरंत 1930 पर कॉल करें और cybercrime.gov.in पर शिकायत दर्ज करें - ForensicIQ आधिकारिक रिपोर्ट दर्ज नहीं करता है"
        }));
    }
    entries
}

pub(crate) async fn create(
    actor: Actor,
    State(state): State<AppState>,
    input: Result<Json<CreateComplaint>, JsonRejection>,
) -> Result<(StatusCode, Json<ComplaintView>), StatusCode> {
    if !matches!(actor, Actor::Victim) {
        return Err(StatusCode::FORBIDDEN);
    }
    let Json(input) = input.map_err(|error| error.status())?;
    if !valid_language(&input.language)
        || !valid_text(&input.summary, 4000)
        || input
            .incident_at_text
            .as_ref()
            .is_some_and(|text| text.contains('\0'))
        || input.amount_minor.is_some_and(|amount| amount <= 0)
        || input.currency.as_ref().is_some_and(|currency| {
            currency.len() != 3 || !currency.bytes().all(|byte| byte.is_ascii_uppercase())
        })
    {
        return Err(INVALID);
    }
    let complaint: Complaint = sqlx::query_as(&format!(
        "INSERT INTO complaints (organization_id, id, complainant_id, language, summary,
                                 incident_at_text, amount_minor, currency)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING {COLUMNS}"
    ))
    .bind(DEMO_ORGANIZATION)
    .bind(Uuid::new_v4().to_string())
    .bind(actor.id())
    .bind(input.language)
    .bind(input.summary)
    .bind(input.incident_at_text)
    .bind(input.amount_minor)
    .bind(input.currency)
    .fetch_one(&state.pool)
    .await
    .map_err(database_error)?;
    Ok((StatusCode::CREATED, Json(complaint.into())))
}

pub(crate) async fn list_own(
    actor: Actor,
    State(state): State<AppState>,
) -> Result<Json<Value>, StatusCode> {
    if !matches!(actor, Actor::Victim) {
        return Err(StatusCode::FORBIDDEN);
    }
    let items = sqlx::query_as::<_, Complaint>(&format!(
        "SELECT {COLUMNS} FROM complaints WHERE organization_id = ? AND complainant_id = ?
         ORDER BY created_at DESC, id DESC"
    ))
    .bind(DEMO_ORGANIZATION)
    .bind(actor.id())
    .fetch_all(&state.pool)
    .await
    .map_err(database_error)?;
    let items: Vec<_> = items.into_iter().map(ComplaintView::from).collect();
    Ok(Json(
        json!({"items": items, "official_submission": OFFICIAL_SUBMISSION}),
    ))
}

pub(crate) async fn get(
    actor: Actor,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<ComplaintDetail>, StatusCode> {
    if !matches!(actor, Actor::Victim) {
        return Err(StatusCode::FORBIDDEN);
    }
    let id = scoped_id(&id)?;
    let mut tx = state.pool.begin().await.map_err(database_error)?;
    let complaint: Complaint = sqlx::query_as(&format!(
        "SELECT {COLUMNS} FROM complaints
         WHERE organization_id = ? AND complainant_id = ? AND id = ?"
    ))
    .bind(DEMO_ORGANIZATION)
    .bind(actor.id())
    .bind(&id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(database_error)?
    .ok_or(StatusCode::NOT_FOUND)?;
    let updates = sqlx::query_as::<_, Update>(
        "SELECT id, message, language, created_at FROM case_updates
         WHERE organization_id = ? AND case_id = ? AND complaint_id = ? AND status = 'approved'
         ORDER BY created_at, id",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(&complaint.linked_case_id)
    .bind(&id)
    .fetch_all(&mut *tx)
    .await
    .map_err(database_error)?;
    tx.commit().await.map_err(database_error)?;
    let guidance = guidance(&complaint.language);
    Ok(Json(ComplaintDetail {
        view: complaint.into(),
        updates,
        guidance,
    }))
}

pub(crate) async fn submit(
    actor: Actor,
    State(state): State<AppState>,
    Path(id): Path<String>,
    input: Result<Option<Json<SubmitComplaint>>, JsonRejection>,
) -> Result<Json<ComplaintView>, StatusCode> {
    if !matches!(actor, Actor::Victim) {
        return Err(StatusCode::FORBIDDEN);
    }
    let id = scoped_id(&id)?;
    let mut tx = state
        .pool
        .begin_with("BEGIN IMMEDIATE")
        .await
        .map_err(database_error)?;
    let status: String = sqlx::query_scalar(
        "SELECT status FROM complaints WHERE organization_id = ? AND complainant_id = ? AND id = ?",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(actor.id())
    .bind(&id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(database_error)?
    .ok_or(StatusCode::NOT_FOUND)?;
    if status != "draft" {
        return Err(StatusCode::CONFLICT);
    }
    let reference = input
        .map_err(|error| error.status())?
        .and_then(|Json(input)| input.external_reference);
    if reference
        .as_ref()
        .is_some_and(|value| !valid_text(value, 200))
    {
        return Err(INVALID);
    }
    let complaint: Complaint = sqlx::query_as(&format!(
        "UPDATE complaints SET status = 'submitted', external_reference = ?,
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE organization_id = ? AND complainant_id = ? AND id = ? RETURNING {COLUMNS}"
    ))
    .bind(reference)
    .bind(DEMO_ORGANIZATION)
    .bind(actor.id())
    .bind(&id)
    .fetch_one(&mut *tx)
    .await
    .map_err(database_error)?;
    tx.commit().await.map_err(database_error)?;
    Ok(Json(complaint.into()))
}

pub(crate) async fn list_staff(
    actor: Actor,
    State(state): State<AppState>,
) -> Result<Json<Value>, StatusCode> {
    if !matches!(actor, Actor::Investigator | Actor::Reviewer) {
        return Err(StatusCode::FORBIDDEN);
    }
    let items = sqlx::query_as::<_, Complaint>(&format!(
        "SELECT {COLUMNS} FROM complaints WHERE organization_id = ? AND status IN ('submitted', 'linked')
         ORDER BY created_at DESC, id DESC LIMIT 100"
    ))
    .bind(DEMO_ORGANIZATION)
    .fetch_all(&state.pool)
    .await
    .map_err(database_error)?;
    let items: Vec<_> = items.into_iter().map(ComplaintView::from).collect();
    Ok(Json(
        json!({"items": items, "official_submission": OFFICIAL_SUBMISSION}),
    ))
}

pub(crate) async fn open_case(
    actor: Actor,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<Response, StatusCode> {
    if !matches!(actor, Actor::Investigator) {
        return Err(StatusCode::FORBIDDEN);
    }
    let id = scoped_id(&id)?;
    let mut tx = state
        .pool
        .begin_with("BEGIN IMMEDIATE")
        .await
        .map_err(database_error)?;
    let (status, linked_case_id): (String, Option<String>) = sqlx::query_as(
        "SELECT status, linked_case_id FROM complaints WHERE organization_id = ? AND id = ?",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(&id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(database_error)?
    .ok_or(StatusCode::NOT_FOUND)?;
    if let Some(case_id) = linked_case_id {
        return Ok((StatusCode::CONFLICT, Json(json!({"case_id": case_id}))).into_response());
    }
    if status != "submitted" {
        return Err(StatusCode::CONFLICT);
    }

    let case = insert_case(
        &mut tx,
        &actor,
        "Victim complaint",
        "Investigate a submitted complaint",
    )
    .await?;
    sqlx::query(
        "UPDATE complaints SET status = 'linked', linked_case_id = ?,
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE organization_id = ? AND id = ?",
    )
    .bind(&case.id)
    .bind(DEMO_ORGANIZATION)
    .bind(&id)
    .execute(&mut *tx)
    .await
    .map_err(database_error)?;
    audit::record(
        &mut tx,
        &case.id,
        actor.id(),
        "complaint.linked",
        "complaint",
        &id,
        "",
    )
    .await?;
    tx.commit().await.map_err(database_error)?;
    Ok((StatusCode::CREATED, Json(json!({"case_id": case.id}))).into_response())
}

pub(crate) async fn create_update(
    actor: Actor,
    State(state): State<AppState>,
    Path(case_id): Path<String>,
    input: Result<Json<CreateUpdate>, JsonRejection>,
) -> Result<(StatusCode, Json<Value>), StatusCode> {
    if !matches!(actor, Actor::Investigator) {
        return Err(StatusCode::FORBIDDEN);
    }
    let case_id = scoped_id(&case_id)?;
    let mut tx = state
        .pool
        .begin_with("BEGIN IMMEDIATE")
        .await
        .map_err(database_error)?;
    require_member(&mut *tx, &case_id, &actor).await?;
    let Json(input) = input.map_err(|error| error.status())?;
    let complaint_id = scoped_id(&input.complaint_id)?;
    if !valid_language(&input.language) || !valid_update(&input.message) {
        return Err(INVALID);
    }
    let id = Uuid::new_v4().to_string();
    let result = sqlx::query(
        "INSERT INTO case_updates (organization_id, case_id, id, complaint_id, message, language, created_by)
         SELECT organization_id, linked_case_id, ?, id, ?, ?, ? FROM complaints
         WHERE organization_id = ? AND linked_case_id = ? AND id = ?",
    )
    .bind(&id)
    .bind(input.message)
    .bind(input.language)
    .bind(actor.id())
    .bind(DEMO_ORGANIZATION)
    .bind(&case_id)
    .bind(complaint_id)
    .execute(&mut *tx)
    .await
    .map_err(database_error)?;
    if result.rows_affected() == 0 {
        return Err(StatusCode::NOT_FOUND);
    }
    audit::record(
        &mut tx,
        &case_id,
        actor.id(),
        "case_update.created",
        "case_update",
        &id,
        "",
    )
    .await?;
    tx.commit().await.map_err(database_error)?;
    Ok((
        StatusCode::CREATED,
        Json(json!({"id": id, "status": "draft"})),
    ))
}

pub(crate) async fn approve_update(
    actor: Actor,
    State(state): State<AppState>,
    Path((case_id, id)): Path<(String, String)>,
) -> Result<StatusCode, StatusCode> {
    if !matches!(actor, Actor::Reviewer) {
        return Err(StatusCode::FORBIDDEN);
    }
    let case_id = scoped_id(&case_id)?;
    let id = scoped_id(&id)?;
    let mut tx = state
        .pool
        .begin_with("BEGIN IMMEDIATE")
        .await
        .map_err(database_error)?;
    require_member(&mut *tx, &case_id, &actor).await?;
    let (message, status): (String, String) = sqlx::query_as(
        "SELECT message, status FROM case_updates WHERE organization_id = ? AND case_id = ? AND id = ?",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(&case_id)
    .bind(&id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(database_error)?
    .ok_or(StatusCode::NOT_FOUND)?;
    if status != "draft" {
        return Err(StatusCode::CONFLICT);
    }
    if !valid_update(&message) {
        return Err(INVALID);
    }
    sqlx::query(
        "UPDATE case_updates SET status = 'approved', approved_by = ?
         WHERE organization_id = ? AND case_id = ? AND id = ?",
    )
    .bind(actor.id())
    .bind(DEMO_ORGANIZATION)
    .bind(&case_id)
    .bind(&id)
    .execute(&mut *tx)
    .await
    .map_err(database_error)?;
    audit::record(
        &mut tx,
        &case_id,
        actor.id(),
        "case_update.approved",
        "case_update",
        &id,
        "",
    )
    .await?;
    tx.commit().await.map_err(database_error)?;
    Ok(StatusCode::NO_CONTENT)
}
