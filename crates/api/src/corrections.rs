use axum::{
    Json,
    extract::{Path, State, rejection::JsonRejection},
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{Actor, AppState, DEMO_ORGANIZATION, database_error, evidence::require_member};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Correction {
    content: String,
    reason: String,
}

#[derive(Serialize)]
pub(crate) struct CorrectionResult {
    observation_id: String,
    revision: i64,
    stale_claim_ids: Vec<String>,
}

pub(crate) async fn correct_observation(
    actor: Actor,
    State(state): State<AppState>,
    Path((case_id, observation_id)): Path<(String, String)>,
    input: Result<Json<Correction>, JsonRejection>,
) -> Result<(StatusCode, Json<CorrectionResult>), Response> {
    let not_found = || StatusCode::NOT_FOUND.into_response();
    let case_id = Uuid::parse_str(&case_id)
        .map_err(|_| not_found())?
        .to_string();
    require_member(&state.pool, &case_id, &actor)
        .await
        .map_err(IntoResponse::into_response)?;
    if !matches!(actor, Actor::Investigator) {
        return Err(StatusCode::FORBIDDEN.into_response());
    }
    let Json(input) = input.map_err(IntoResponse::into_response)?;
    if !(1..=10000).contains(&input.content.chars().count())
        || !(1..=500).contains(&input.reason.chars().count())
    {
        return Err(StatusCode::UNPROCESSABLE_ENTITY.into_response());
    }

    let db_error = |error| database_error(error).into_response();
    let mut transaction = state.pool.begin().await.map_err(db_error)?;
    let revision = sqlx::query_scalar(
        "INSERT INTO observation_revisions (
             organization_id, case_id, observation_id, revision, content, reason, actor_id
         )
         SELECT o.organization_id, o.case_id, o.id, COALESCE((
             SELECT MAX(r.revision) FROM observation_revisions r
             WHERE r.organization_id = o.organization_id AND r.case_id = o.case_id
               AND r.observation_id = o.id
         ), 0) + 1, ?, ?, ?
         FROM observations o WHERE o.organization_id = ? AND o.case_id = ? AND o.id = ?
         RETURNING revision",
    )
    .bind(&input.content)
    .bind(&input.reason)
    .bind(actor.id())
    .bind(DEMO_ORGANIZATION)
    .bind(&case_id)
    .bind(&observation_id)
    .fetch_optional(&mut *transaction)
    .await
    .map_err(db_error)?
    .ok_or_else(not_found)?;

    let mut stale_claim_ids = sqlx::query_scalar(
        "UPDATE claims SET status = 'stale', stale_reason = ?1, version = version + 1
         WHERE organization_id = ?2 AND case_id = ?3 AND id IN (
             SELECT claim_id FROM claim_sources
             WHERE organization_id = ?2 AND case_id = ?3 AND observation_id = ?4
         )
         RETURNING id",
    )
    .bind(&input.reason)
    .bind(DEMO_ORGANIZATION)
    .bind(&case_id)
    .bind(&observation_id)
    .fetch_all(&mut *transaction)
    .await
    .map_err(db_error)?;
    stale_claim_ids.sort_unstable();
    crate::audit::record(
        &mut transaction,
        &case_id,
        actor.id(),
        "observation.corrected",
        "observation",
        &observation_id,
        &format!("stale_claim_count={}", stale_claim_ids.len()),
    )
    .await
    .map_err(IntoResponse::into_response)?;
    transaction.commit().await.map_err(db_error)?;
    Ok((
        StatusCode::CREATED,
        Json(CorrectionResult {
            observation_id,
            revision,
            stale_claim_ids,
        }),
    ))
}
