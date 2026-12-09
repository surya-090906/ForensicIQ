use std::collections::HashMap;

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
pub(crate) struct CreateClaim {
    proposition: String,
    kind: String,
    sources: Vec<ClaimSource>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct ClaimSource {
    observation_id: String,
    role: String,
}

#[derive(Serialize, sqlx::FromRow)]
struct Claim {
    id: String,
    proposition: String,
    kind: String,
    status: String,
    version: i64,
    created_by: String,
    created_at: String,
}

#[derive(Serialize)]
pub(crate) struct ClaimWithSources {
    #[serde(flatten)]
    claim: Claim,
    sources: Vec<ClaimSource>,
}

pub(crate) async fn create_claim(
    actor: Actor,
    State(state): State<AppState>,
    Path(case_id): Path<String>,
    input: Result<Json<CreateClaim>, JsonRejection>,
) -> Result<(StatusCode, Json<ClaimWithSources>), Response> {
    let case_id = Uuid::parse_str(&case_id)
        .map_err(|_| StatusCode::NOT_FOUND.into_response())?
        .to_string();
    require_member(&state.pool, &case_id, &actor)
        .await
        .map_err(IntoResponse::into_response)?;
    if !matches!(actor, Actor::Investigator) {
        return Err(StatusCode::FORBIDDEN.into_response());
    }
    let Json(mut input) = input.map_err(IntoResponse::into_response)?;
    let proposition = input.proposition.trim();
    let invalid = || StatusCode::UNPROCESSABLE_ENTITY.into_response();
    if !(1..=2000).contains(&proposition.chars().count())
        || !matches!(input.kind.as_str(), "observation" | "inference")
        || input.sources.len() > 50
        || input
            .sources
            .iter()
            .any(|source| !matches!(source.role.as_str(), "supports" | "contradicts"))
        || (input.kind == "observation"
            && !input.sources.iter().any(|source| source.role == "supports"))
    {
        return Err(invalid());
    }
    input
        .sources
        .sort_unstable_by(|a, b| a.observation_id.cmp(&b.observation_id));
    if input
        .sources
        .windows(2)
        .any(|pair| pair[0].observation_id == pair[1].observation_id)
    {
        return Err(invalid());
    }

    let db_error = |error| database_error(error).into_response();
    let id = Uuid::new_v4().to_string();
    let mut transaction = state.pool.begin().await.map_err(db_error)?;
    let claim = sqlx::query_as::<_, Claim>(
        "INSERT INTO claims (organization_id, case_id, id, proposition, kind, created_by)
         VALUES (?, ?, ?, ?, ?, ?)
         RETURNING id, proposition, kind, status, version, created_by, created_at",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(&case_id)
    .bind(&id)
    .bind(proposition)
    .bind(&input.kind)
    .bind(actor.id())
    .fetch_one(&mut *transaction)
    .await
    .map_err(db_error)?;
    for source in &input.sources {
        let result = sqlx::query(
            "INSERT INTO claim_sources (organization_id, case_id, claim_id, observation_id, role)
             SELECT organization_id, case_id, ?, id, ? FROM observations
             WHERE organization_id = ? AND case_id = ? AND id = ?",
        )
        .bind(&id)
        .bind(&source.role)
        .bind(DEMO_ORGANIZATION)
        .bind(&case_id)
        .bind(&source.observation_id)
        .execute(&mut *transaction)
        .await
        .map_err(db_error)?;
        if result.rows_affected() == 0 {
            return Err(invalid());
        }
    }
    transaction.commit().await.map_err(db_error)?;
    Ok((
        StatusCode::CREATED,
        Json(ClaimWithSources {
            claim,
            sources: input.sources,
        }),
    ))
}

pub(crate) async fn list_claims(
    actor: Actor,
    State(state): State<AppState>,
    Path(case_id): Path<String>,
) -> Result<Json<Vec<ClaimWithSources>>, StatusCode> {
    let case_id = Uuid::parse_str(&case_id)
        .map_err(|_| StatusCode::NOT_FOUND)?
        .to_string();
    require_member(&state.pool, &case_id, &actor).await?;
    let claims = sqlx::query_as::<_, Claim>(
        "SELECT id, proposition, kind, status, version, created_by, created_at
         FROM claims WHERE organization_id = ? AND case_id = ? ORDER BY created_at, id",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(&case_id)
    .fetch_all(&state.pool)
    .await
    .map_err(database_error)?;
    let rows = sqlx::query_as::<_, (String, String, String)>(
        "SELECT claim_id, observation_id, role FROM claim_sources
         WHERE organization_id = ? AND case_id = ? ORDER BY claim_id, observation_id",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(&case_id)
    .fetch_all(&state.pool)
    .await
    .map_err(database_error)?;
    let mut sources = HashMap::<_, Vec<_>>::new();
    for (claim_id, observation_id, role) in rows {
        sources.entry(claim_id).or_default().push(ClaimSource {
            observation_id,
            role,
        });
    }
    Ok(Json(
        claims
            .into_iter()
            .map(|claim| ClaimWithSources {
                sources: sources.remove(&claim.id).unwrap_or_default(),
                claim,
            })
            .collect(),
    ))
}
