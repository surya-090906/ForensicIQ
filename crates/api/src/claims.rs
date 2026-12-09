use std::collections::{BTreeMap, HashMap};

use axum::{
    Json,
    extract::{Path, State, rejection::JsonRejection},
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    Actor, AppState, DEMO_ORGANIZATION, database_error, evidence::require_member,
    what_if::Exclusions,
};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct CreateClaim {
    proposition: String,
    kind: String,
    sources: Vec<ClaimSource>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct ReviewClaim {
    decision: Decision,
    reason: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct RevalidateClaim {
    reason: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Decision {
    Approve,
    Reject,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct ClaimSource {
    observation_id: String,
    role: String,
}

#[derive(Serialize)]
struct ClaimSourceWithRevision {
    #[serde(flatten)]
    source: ClaimSource,
    revision: i64,
}

#[derive(Serialize, sqlx::FromRow)]
struct Claim {
    id: String,
    proposition: String,
    kind: String,
    status: String,
    stale_reason: Option<String>,
    version: i64,
    created_by: String,
    created_at: String,
    reviewed_by: Option<String>,
    reviewed_at: Option<String>,
    review_count: i64,
}

#[derive(Serialize)]
pub(crate) struct ClaimWithSources {
    #[serde(flatten)]
    claim: Claim,
    sources: Vec<ClaimSourceWithRevision>,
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
         RETURNING id, proposition, kind, status, stale_reason, version, created_by, created_at,
                   reviewed_by, reviewed_at, 0 AS review_count",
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
    let mut sources = Vec::with_capacity(input.sources.len());
    for source in input.sources {
        let revision = sqlx::query_scalar(
            "INSERT INTO claim_sources (
                 organization_id, case_id, claim_id, observation_id, role, cited_revision
             )
             SELECT o.organization_id, o.case_id, ?, o.id, ?, COALESCE((
                 SELECT MAX(r.revision) FROM observation_revisions r
                 WHERE r.organization_id = o.organization_id AND r.case_id = o.case_id
                   AND r.observation_id = o.id
             ), 0)
             FROM observations o WHERE o.organization_id = ? AND o.case_id = ? AND o.id = ?
             RETURNING cited_revision",
        )
        .bind(&id)
        .bind(&source.role)
        .bind(DEMO_ORGANIZATION)
        .bind(&case_id)
        .bind(&source.observation_id)
        .fetch_optional(&mut *transaction)
        .await
        .map_err(db_error)?
        .ok_or_else(invalid)?;
        sources.push(ClaimSourceWithRevision { source, revision });
    }
    crate::audit::record(
        &mut transaction,
        &case_id,
        actor.id(),
        "claim.created",
        "claim",
        &id,
        "",
    )
    .await
    .map_err(IntoResponse::into_response)?;
    transaction.commit().await.map_err(db_error)?;
    Ok((
        StatusCode::CREATED,
        Json(ClaimWithSources { claim, sources }),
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
    let mut transaction = state.pool.begin().await.map_err(database_error)?;
    let claims = sqlx::query_as::<_, Claim>(
        "SELECT id, proposition, kind, status, stale_reason, version, created_by, created_at,
                reviewed_by, reviewed_at, (
                    SELECT COUNT(*) FROM claim_reviews r
                    WHERE r.organization_id = c.organization_id AND r.case_id = c.case_id
                      AND r.claim_id = c.id
                ) AS review_count
         FROM claims c WHERE organization_id = ? AND case_id = ? ORDER BY created_at, id",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(&case_id)
    .fetch_all(&mut *transaction)
    .await
    .map_err(database_error)?;
    let rows = sqlx::query_as::<_, (String, String, String, i64)>(
        "SELECT s.claim_id, s.observation_id, s.role, COALESCE((
             SELECT MAX(r.revision) FROM observation_revisions r
             WHERE r.organization_id = s.organization_id AND r.case_id = s.case_id
               AND r.observation_id = s.observation_id
         ), 0)
         FROM claim_sources s WHERE s.organization_id = ? AND s.case_id = ?
         ORDER BY s.claim_id, s.observation_id",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(&case_id)
    .fetch_all(&mut *transaction)
    .await
    .map_err(database_error)?;
    transaction.commit().await.map_err(database_error)?;
    let mut sources = HashMap::<_, Vec<_>>::new();
    for (claim_id, observation_id, role, revision) in rows {
        sources
            .entry(claim_id)
            .or_default()
            .push(ClaimSourceWithRevision {
                source: ClaimSource {
                    observation_id,
                    role,
                },
                revision,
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

pub(crate) async fn review_claim(
    actor: Actor,
    State(state): State<AppState>,
    Path((case_id, claim_id)): Path<(String, String)>,
    input: Result<Json<ReviewClaim>, JsonRejection>,
) -> Result<StatusCode, Response> {
    let not_found = || StatusCode::NOT_FOUND.into_response();
    let case_id = Uuid::parse_str(&case_id)
        .map_err(|_| not_found())?
        .to_string();
    require_member(&state.pool, &case_id, &actor)
        .await
        .map_err(IntoResponse::into_response)?;
    if !matches!(actor, Actor::Reviewer) {
        return Err(StatusCode::FORBIDDEN.into_response());
    }
    let claim_id = Uuid::parse_str(&claim_id)
        .map_err(|_| not_found())?
        .to_string();

    let db_error = |error| database_error(error).into_response();
    let mut transaction = state
        .pool
        .begin_with("BEGIN IMMEDIATE")
        .await
        .map_err(db_error)?;
    let (kind, status, creator, reviewed_revisions) =
        sqlx::query_as::<_, (String, String, String, Option<String>)>(
            "SELECT kind, status, created_by, reviewed_revisions FROM claims
             WHERE organization_id = ? AND case_id = ? AND id = ?",
        )
        .bind(DEMO_ORGANIZATION)
        .bind(&case_id)
        .bind(&claim_id)
        .fetch_optional(&mut *transaction)
        .await
        .map_err(db_error)?
        .ok_or_else(not_found)?;
    if creator == actor.id() {
        return Err(StatusCode::FORBIDDEN.into_response());
    }
    let Json(input) = input.map_err(IntoResponse::into_response)?;
    if !(1..=500).contains(&input.reason.chars().count()) {
        return Err(StatusCode::UNPROCESSABLE_ENTITY.into_response());
    }

    let (decision, new_status, snapshot) = match input.decision {
        Decision::Approve => {
            let sources = sqlx::query_as::<_, (String, String, i64, i64)>(
                "SELECT s.observation_id, s.role, s.cited_revision, COALESCE((
                     SELECT MAX(r.revision) FROM observation_revisions r
                     WHERE r.organization_id = s.organization_id AND r.case_id = s.case_id
                       AND r.observation_id = s.observation_id
                 ), 0)
                 FROM claim_sources s
                 WHERE s.organization_id = ? AND s.case_id = ? AND s.claim_id = ?",
            )
            .bind(DEMO_ORGANIZATION)
            .bind(&case_id)
            .bind(&claim_id)
            .fetch_all(&mut *transaction)
            .await
            .map_err(db_error)?;
            let json_error = |_| StatusCode::INTERNAL_SERVER_ERROR.into_response();
            let reviewed: BTreeMap<String, i64> =
                serde_json::from_str(reviewed_revisions.as_deref().unwrap_or("{}"))
                    .map_err(json_error)?;
            let mut blocked_by = Vec::new();
            if status == "stale" {
                blocked_by.push("stale");
            }
            if sources
                .iter()
                .any(|(id, _, cited, latest)| latest > reviewed.get(id).unwrap_or(cited))
            {
                blocked_by.push("source_revision_changed");
            }
            if kind == "observation" && !sources.iter().any(|(_, role, _, _)| role == "supports") {
                blocked_by.push("missing_support");
            }
            if !blocked_by.is_empty() {
                return Err((
                    StatusCode::CONFLICT,
                    Json(serde_json::json!({ "blocked_by": blocked_by })),
                )
                    .into_response());
            }
            let revisions: BTreeMap<_, _> = sources
                .into_iter()
                .map(|(id, _, _, latest)| (id, latest))
                .collect();
            let snapshot = serde_json::to_string(&revisions).map_err(json_error)?;
            ("approve", "approved", Some(snapshot))
        }
        Decision::Reject => ("reject", "draft", None),
    };

    let reviewed_at = record_review(
        &mut transaction,
        &case_id,
        &claim_id,
        decision,
        &input.reason,
        &actor,
    )
    .await
    .map_err(db_error)?;
    sqlx::query(
        "UPDATE claims SET status = ?1, stale_reason = NULL, version = version + 1,
             reviewed_by = CASE WHEN ?2 IS NULL THEN reviewed_by ELSE ?3 END,
             reviewed_at = CASE WHEN ?2 IS NULL THEN reviewed_at ELSE ?4 END,
             reviewed_revisions = COALESCE(?2, reviewed_revisions)
         WHERE organization_id = ?5 AND case_id = ?6 AND id = ?7",
    )
    .bind(new_status)
    .bind(snapshot)
    .bind(actor.id())
    .bind(reviewed_at)
    .bind(DEMO_ORGANIZATION)
    .bind(&case_id)
    .bind(&claim_id)
    .execute(&mut *transaction)
    .await
    .map_err(db_error)?;
    crate::audit::record(
        &mut transaction,
        &case_id,
        actor.id(),
        "claim.reviewed",
        "claim",
        &claim_id,
        &format!("decision={decision}"),
    )
    .await
    .map_err(IntoResponse::into_response)?;
    transaction.commit().await.map_err(db_error)?;
    Ok(StatusCode::NO_CONTENT)
}

pub(crate) async fn revalidate_claim(
    actor: Actor,
    State(state): State<AppState>,
    Path((case_id, claim_id)): Path<(String, String)>,
    input: Result<Json<RevalidateClaim>, JsonRejection>,
) -> Result<StatusCode, Response> {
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
    let claim_id = Uuid::parse_str(&claim_id)
        .map_err(|_| not_found())?
        .to_string();
    let db_error = |error| database_error(error).into_response();
    let mut transaction = state
        .pool
        .begin_with("BEGIN IMMEDIATE")
        .await
        .map_err(db_error)?;
    let status: String = sqlx::query_scalar(
        "SELECT status FROM claims WHERE organization_id = ? AND case_id = ? AND id = ?",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(&case_id)
    .bind(&claim_id)
    .fetch_optional(&mut *transaction)
    .await
    .map_err(db_error)?
    .ok_or_else(not_found)?;
    let Json(input) = input.map_err(IntoResponse::into_response)?;
    if !(1..=500).contains(&input.reason.chars().count()) {
        return Err(StatusCode::UNPROCESSABLE_ENTITY.into_response());
    }
    if status != "stale" {
        return Err(StatusCode::CONFLICT.into_response());
    }

    sqlx::query(
        "UPDATE claims SET status = 'draft', stale_reason = NULL, version = version + 1,
             reviewed_revisions = (
                 SELECT json_group_object(s.observation_id, COALESCE((
                     SELECT MAX(r.revision) FROM observation_revisions r
                     WHERE r.organization_id = s.organization_id AND r.case_id = s.case_id
                       AND r.observation_id = s.observation_id
                 ), 0))
                 FROM claim_sources s
                 WHERE s.organization_id = ?1 AND s.case_id = ?2 AND s.claim_id = ?3
             )
         WHERE organization_id = ?1 AND case_id = ?2 AND id = ?3",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(&case_id)
    .bind(&claim_id)
    .execute(&mut *transaction)
    .await
    .map_err(db_error)?;
    record_review(
        &mut transaction,
        &case_id,
        &claim_id,
        "revalidated",
        &input.reason,
        &actor,
    )
    .await
    .map_err(db_error)?;
    crate::audit::record(
        &mut transaction,
        &case_id,
        actor.id(),
        "claim.revalidated",
        "claim",
        &claim_id,
        "",
    )
    .await
    .map_err(IntoResponse::into_response)?;
    transaction.commit().await.map_err(db_error)?;
    Ok(StatusCode::NO_CONTENT)
}

async fn record_review(
    transaction: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    case_id: &str,
    claim_id: &str,
    decision: &str,
    reason: &str,
    actor: &Actor,
) -> Result<String, sqlx::Error> {
    sqlx::query_scalar(
        "INSERT INTO claim_reviews (
             organization_id, case_id, claim_id, sequence, decision, reason, actor_id
         )
         SELECT ?1, ?2, ?3, COALESCE(MAX(sequence), 0) + 1, ?4, ?5, ?6
         FROM claim_reviews WHERE organization_id = ?1 AND case_id = ?2 AND claim_id = ?3
         RETURNING created_at",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(case_id)
    .bind(claim_id)
    .bind(decision)
    .bind(reason)
    .bind(actor.id())
    .fetch_one(&mut **transaction)
    .await
}

#[derive(sqlx::FromRow)]
pub(crate) struct ClaimSupport {
    pub(crate) id: String,
    pub(crate) proposition: String,
    pub(crate) sources: i64,
    pub(crate) supporting_sources: i64,
}

pub(crate) async fn load_claim_support(
    db: &mut sqlx::SqliteConnection,
    case_id: &str,
    exclusions: &Exclusions,
) -> Result<Vec<ClaimSupport>, StatusCode> {
    sqlx::query_as(
        "SELECT c.id, c.proposition, COUNT(o.id) AS sources,
                COUNT(CASE WHEN s.role = 'supports' THEN o.id END) AS supporting_sources
         FROM claims c
         LEFT JOIN claim_sources s ON s.organization_id = c.organization_id
           AND s.case_id = c.case_id AND s.claim_id = c.id
         LEFT JOIN observations o ON o.organization_id = s.organization_id
           AND o.case_id = s.case_id AND o.id = s.observation_id
           AND o.evidence_id NOT IN (SELECT value FROM json_each(?3))
           AND o.id NOT IN (SELECT value FROM json_each(?4))
         WHERE c.organization_id = ?1 AND c.case_id = ?2
         GROUP BY c.id ORDER BY c.id",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(case_id)
    .bind(exclusions.evidence_json())
    .bind(exclusions.observations_json())
    .fetch_all(db)
    .await
    .map_err(database_error)
}
