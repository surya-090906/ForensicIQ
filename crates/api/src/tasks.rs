use axum::{
    Json,
    extract::{
        Path, Query, State,
        rejection::{JsonRejection, QueryRejection},
    },
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde::{Deserialize, Serialize};
use sqlx::SqliteConnection;
use uuid::Uuid;

use crate::{
    Actor, AppState, DEMO_ORGANIZATION, audit, database_error,
    evidence::require_member,
    timeline::{Precision, parse_timestamp},
};

const COLUMNS: &str = "id, title, detail, status, due_at, assignee_id, depends_on_task_id,
    created_by, created_at, completed_at";

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct CreateTask {
    title: String,
    detail: Option<String>,
    due_at: Option<String>,
    assignee_id: Option<String>,
    depends_on_task_id: Option<String>,
}

#[derive(Deserialize)]
pub(crate) struct Filters {
    status: Option<String>,
    assignee: Option<String>,
}

#[derive(Serialize, sqlx::FromRow)]
pub(crate) struct Task {
    id: String,
    title: String,
    detail: Option<String>,
    status: String,
    pub(crate) due_at: Option<String>,
    assignee_id: Option<String>,
    depends_on_task_id: Option<String>,
    created_by: String,
    created_at: String,
    completed_at: Option<String>,
}

fn valid_assignee(id: &str) -> bool {
    id == Actor::Investigator.id() || id == Actor::Reviewer.id()
}

pub(crate) fn deadline_utc(raw: &str) -> Option<String> {
    let raw = raw.to_ascii_uppercase();
    let local = raw.get(..19)?;
    let offset_start = raw
        .len()
        .checked_sub(if raw.ends_with('Z') { 1 } else { 6 })?;
    if local.as_bytes()[10] != b'T'
        || offset_start < 19
        || (!raw.ends_with('Z') && raw.as_bytes()[offset_start + 3] != b':')
        || raw.ends_with("-00:00")
    {
        return None;
    }
    let parsed = parse_timestamp(&raw)?;
    if parsed.precision != Precision::Second {
        return None;
    }
    let utc = parsed.utc?;
    let fraction = raw.get(19..offset_start)?.trim_end_matches('0');
    let fraction = if fraction == "." { "" } else { fraction };
    Some(format!("{}{fraction}Z", utc.strip_suffix('Z')?))
}

pub(crate) async fn create(
    actor: Actor,
    State(state): State<AppState>,
    Path(case_id): Path<String>,
    input: Result<Json<CreateTask>, JsonRejection>,
) -> Result<(StatusCode, Json<Task>), Response> {
    let case_id = scoped_id(&case_id).map_err(IntoResponse::into_response)?;
    let db_error = |error| database_error(error).into_response();
    let mut tx = state
        .pool
        .begin_with("BEGIN IMMEDIATE")
        .await
        .map_err(db_error)?;
    require_member(&mut *tx, &case_id, &actor)
        .await
        .map_err(IntoResponse::into_response)?;
    let Json(input) = input.map_err(IntoResponse::into_response)?;
    let invalid = || StatusCode::UNPROCESSABLE_ENTITY.into_response();
    let title = input.title.trim();
    if !(1..=200).contains(&title.chars().count())
        || input.title.contains('\0')
        || input
            .detail
            .as_ref()
            .is_some_and(|detail| detail.contains('\0') || detail.chars().count() > 2000)
        || input
            .assignee_id
            .as_deref()
            .is_some_and(|id| !valid_assignee(id))
    {
        return Err(invalid());
    }
    let due_at = match input.due_at {
        Some(raw) => Some(deadline_utc(&raw).ok_or_else(invalid)?),
        None => None,
    };
    let dependency = match input.depends_on_task_id {
        Some(id) => Some(Uuid::parse_str(&id).map_err(|_| invalid())?.to_string()),
        None => None,
    };
    let task = sqlx::query_as::<_, Task>(&format!(
        "INSERT INTO tasks (organization_id, case_id, id, title, detail, due_at,
                            assignee_id, depends_on_task_id, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING {COLUMNS}"
    ))
    .bind(DEMO_ORGANIZATION)
    .bind(&case_id)
    .bind(Uuid::new_v4().to_string())
    .bind(title)
    .bind(input.detail)
    .bind(due_at)
    .bind(input.assignee_id)
    .bind(dependency)
    .bind(actor.id())
    .fetch_one(&mut *tx)
    .await
    .map_err(|error| match error.as_database_error() {
        Some(db) if db.is_foreign_key_violation() => invalid(),
        _ => db_error(error),
    })?;
    audit::record(
        &mut tx,
        &case_id,
        actor.id(),
        "task.created",
        "task",
        &task.id,
        "",
    )
    .await
    .map_err(IntoResponse::into_response)?;
    tx.commit().await.map_err(db_error)?;
    Ok((StatusCode::CREATED, Json(task)))
}

#[derive(Serialize)]
pub(crate) struct TaskList {
    items: Vec<Task>,
}

pub(crate) async fn list(
    actor: Actor,
    State(state): State<AppState>,
    Path(case_id): Path<String>,
    filters: Result<Query<Filters>, QueryRejection>,
) -> Result<Json<TaskList>, StatusCode> {
    let case_id = scoped_id(&case_id)?;
    let mut tx = state.pool.begin().await.map_err(database_error)?;
    require_member(&mut *tx, &case_id, &actor).await?;
    let Query(filters) = filters.map_err(|_| StatusCode::BAD_REQUEST)?;
    let status = filters.status.as_deref();
    let assignee = filters.assignee.as_deref();
    if status.is_some_and(|status| !matches!(status, "open" | "done" | "cancelled"))
        || assignee.is_some_and(|id| !valid_assignee(id))
    {
        return Err(StatusCode::BAD_REQUEST);
    }
    let items = select(&mut tx, &case_id, status, assignee, 200).await?;
    tx.commit().await.map_err(database_error)?;
    Ok(Json(TaskList { items }))
}

pub(crate) async fn select(
    db: &mut SqliteConnection,
    case_id: &str,
    status: Option<&str>,
    assignee: Option<&str>,
    limit: i64,
) -> Result<Vec<Task>, StatusCode> {
    sqlx::query_as::<_, Task>(&format!(
        "SELECT {COLUMNS} FROM tasks WHERE organization_id = ?1 AND case_id = ?2
           AND (?3 IS NULL OR status = ?3) AND (?4 IS NULL OR assignee_id = ?4)
         ORDER BY rtrim(due_at, 'Z') NULLS LAST, created_at, id LIMIT ?5"
    ))
    .bind(DEMO_ORGANIZATION)
    .bind(case_id)
    .bind(status)
    .bind(assignee)
    .bind(limit)
    .fetch_all(db)
    .await
    .map_err(database_error)
}

pub(crate) async fn complete(
    actor: Actor,
    State(state): State<AppState>,
    Path(ids): Path<(String, String)>,
) -> Result<StatusCode, Response> {
    transition(actor, state, ids, true).await
}

pub(crate) async fn cancel(
    actor: Actor,
    State(state): State<AppState>,
    Path(ids): Path<(String, String)>,
) -> Result<StatusCode, Response> {
    transition(actor, state, ids, false).await
}

async fn transition(
    actor: Actor,
    state: AppState,
    (case_id, task_id): (String, String),
    complete: bool,
) -> Result<StatusCode, Response> {
    let case_id = scoped_id(&case_id).map_err(IntoResponse::into_response)?;
    let task_id = scoped_id(&task_id).map_err(IntoResponse::into_response)?;
    let db_error = |error| database_error(error).into_response();
    let mut tx = state
        .pool
        .begin_with("BEGIN IMMEDIATE")
        .await
        .map_err(db_error)?;
    require_member(&mut *tx, &case_id, &actor)
        .await
        .map_err(IntoResponse::into_response)?;
    let (creator, assignee, status, blocked_by): (String, Option<String>, String, Option<String>) =
        sqlx::query_as(
            "SELECT t.created_by, t.assignee_id, t.status,
                    CASE WHEN d.status IS NOT 'done' THEN t.depends_on_task_id END
             FROM tasks t LEFT JOIN tasks d ON d.organization_id = t.organization_id
             AND d.case_id = t.case_id AND d.id = t.depends_on_task_id
             WHERE t.organization_id = ? AND t.case_id = ? AND t.id = ?",
        )
        .bind(DEMO_ORGANIZATION)
        .bind(&case_id)
        .bind(&task_id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(db_error)?
        .ok_or_else(|| StatusCode::NOT_FOUND.into_response())?;
    if creator != actor.id() && assignee.as_deref() != Some(actor.id()) {
        return Err(StatusCode::FORBIDDEN.into_response());
    }
    if status != "open" {
        return Err(StatusCode::CONFLICT.into_response());
    }
    if let Some(dependency) = blocked_by.filter(|_| complete) {
        return Err((
            StatusCode::CONFLICT,
            Json(serde_json::json!({
                "blocked_by": dependency
            })),
        )
            .into_response());
    }
    let (status, action) = if complete {
        ("done", "task.completed")
    } else {
        ("cancelled", "task.cancelled")
    };
    sqlx::query(
        "UPDATE tasks SET status = ?1,
            completed_at = CASE WHEN ?1 = 'done' THEN strftime('%Y-%m-%dT%H:%M:%fZ', 'now') END
         WHERE organization_id = ?2 AND case_id = ?3 AND id = ?4",
    )
    .bind(status)
    .bind(DEMO_ORGANIZATION)
    .bind(&case_id)
    .bind(&task_id)
    .execute(&mut *tx)
    .await
    .map_err(db_error)?;
    audit::record(&mut tx, &case_id, actor.id(), action, "task", &task_id, "")
        .await
        .map_err(IntoResponse::into_response)?;
    tx.commit().await.map_err(db_error)?;
    Ok(StatusCode::NO_CONTENT)
}

pub(crate) fn scoped_id(id: &str) -> Result<String, StatusCode> {
    Uuid::parse_str(id)
        .map(|id| id.to_string())
        .map_err(|_| StatusCode::NOT_FOUND)
}
