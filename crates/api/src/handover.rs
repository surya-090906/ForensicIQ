use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
};
use serde::Serialize;
use serde_json::{Value, json};

use crate::{
    Actor, AppState, DEMO_ORGANIZATION, audit, database_error, evidence::require_member, recovery,
    tasks, transactions,
};

#[derive(Serialize, sqlx::FromRow)]
struct CaseSummary {
    id: String,
    title: String,
    purpose: String,
}

#[derive(Serialize, sqlx::FromRow)]
struct StaleClaim {
    id: String,
    proposition: String,
    stale_reason: Option<String>,
}

#[derive(Serialize)]
struct OpenTask {
    #[serde(flatten)]
    task: tasks::Task,
    overdue: bool,
}

pub(crate) async fn get(
    actor: Actor,
    State(state): State<AppState>,
    Path(case_id): Path<String>,
) -> Result<Json<Value>, StatusCode> {
    let case_id = tasks::scoped_id(&case_id)?;
    let mut db = state.pool.begin().await.map_err(database_error)?;
    require_member(&mut *db, &case_id, &actor).await?;
    let case = sqlx::query_as::<_, CaseSummary>(
        "SELECT id, title, purpose FROM cases WHERE organization_id = ? AND id = ?",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(&case_id)
    .fetch_one(&mut *db)
    .await
    .map_err(database_error)?;
    let (generated_at, evidence_count, observation_count): (String, i64, i64) = sqlx::query_as(
        "SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
            (SELECT COUNT(*) FROM evidence WHERE organization_id = ?1 AND case_id = ?2),
            (SELECT COUNT(*) FROM observations WHERE organization_id = ?1 AND case_id = ?2)",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(&case_id)
    .fetch_one(&mut *db)
    .await
    .map_err(database_error)?;
    let now = tasks::deadline_utc(&generated_at).ok_or(StatusCode::INTERNAL_SERVER_ERROR)?;
    let (draft, stale, approved): (i64, i64, i64) = sqlx::query_as(
        "SELECT COUNT(CASE WHEN status = 'draft' THEN 1 END),
                COUNT(CASE WHEN status = 'stale' THEN 1 END),
                COUNT(CASE WHEN status = 'approved' THEN 1 END)
         FROM claims WHERE organization_id = ? AND case_id = ?",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(&case_id)
    .fetch_one(&mut *db)
    .await
    .map_err(database_error)?;
    let stale_claims = sqlx::query_as::<_, StaleClaim>(
        "SELECT id, proposition, stale_reason FROM claims
         WHERE organization_id = ? AND case_id = ? AND status = 'stale'
         ORDER BY created_at, id",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(&case_id)
    .fetch_all(&mut *db)
    .await
    .map_err(database_error)?;
    let open_tasks: Vec<_> = tasks::select(&mut db, &case_id, Some("open"), None, -1)
        .await?
        .into_iter()
        .map(|task| OpenTask {
            overdue: task
                .due_at
                .as_deref()
                .and_then(tasks::deadline_utc)
                .is_some_and(|due| due.trim_end_matches('Z') < now.trim_end_matches('Z')),
            task,
        })
        .collect();
    let exceptions = transactions::open_exceptions(&mut db, &case_id).await?;
    let recovery = recovery::summarize(&mut db, &case_id).await?;
    let audit = audit::verify_chain(&mut db, &case_id).await?;
    db.commit().await.map_err(database_error)?;
    Ok(Json(json!({
        "case": case,
        "generated_at": generated_at,
        "evidence_count": evidence_count,
        "observation_count": observation_count,
        "claims": { "draft": draft, "stale": stale, "approved": approved },
        "stale_claims": stale_claims,
        "open_tasks": open_tasks,
        "open_reconciliation_exceptions": exceptions,
        "recovery": recovery.totals_by_currency,
        "audit": { "last_sequence": audit.last_sequence, "chain_valid": audit.failure.is_none() },
        "unresolved_notes": [],
    })))
}
