use axum::{
    Json,
    extract::{Path, Query, State},
    http::StatusCode,
};
use serde::{Deserialize, Serialize};
use sqlx::{QueryBuilder, Sqlite, SqlitePool};
use uuid::Uuid;

use super::{database_error, extract, require_member};
use crate::{Actor, AppState, DEMO_ORGANIZATION};

#[derive(Deserialize)]
pub(crate) struct IdentifierQuery {
    kind: Option<String>,
    value: Option<String>,
}

#[derive(Serialize, sqlx::FromRow)]
pub(crate) struct Identifier {
    id: String,
    kind: String,
    raw: String,
    normalized: String,
    evidence_id: String,
    observation_id: String,
    locator: String,
}

pub(crate) async fn exact_matches(
    pool: &SqlitePool,
    case_id: &str,
    value: &str,
    evidence_id: Option<&str>,
    filename_pattern: Option<&str>,
) -> sqlx::Result<Vec<Identifier>> {
    let Some((kind, normalized)) = ["email", "phone", "ipv4", "url"]
        .into_iter()
        .find_map(|kind| extract::normalize(kind, value).map(|value| (kind, value)))
    else {
        return Ok(Vec::new());
    };
    sqlx::query_as(
        "SELECT i.id, i.kind, i.raw, i.normalized, i.evidence_id, i.observation_id, i.locator
         FROM identifiers i JOIN evidence e
           ON (e.organization_id, e.case_id, e.id) = (i.organization_id, i.case_id, i.evidence_id)
         WHERE i.organization_id = ? AND i.case_id = ? AND i.kind = ? AND i.normalized = ?
           AND (?5 IS NULL OR i.evidence_id = ?5)
           AND (?6 IS NULL OR e.filename LIKE ?6 ESCAPE '\\')
         ORDER BY i.kind, i.normalized, i.evidence_id, i.locator, i.id LIMIT 500",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(case_id)
    .bind(kind)
    .bind(normalized)
    .bind(evidence_id)
    .bind(filename_pattern)
    .fetch_all(pool)
    .await
}

#[derive(Serialize)]
pub(crate) struct Identifiers {
    items: Vec<Identifier>,
}

pub(crate) async fn list_identifiers(
    actor: Actor,
    State(state): State<AppState>,
    Path(case_id): Path<String>,
    Query(query): Query<IdentifierQuery>,
) -> Result<Json<Identifiers>, StatusCode> {
    let case_id = Uuid::parse_str(&case_id)
        .map_err(|_| StatusCode::NOT_FOUND)?
        .to_string();
    require_member(&state.pool, &case_id, &actor).await?;

    let kind = query.kind.as_deref();
    if kind.is_some_and(|kind| !extract::KINDS.contains(&kind))
        || (kind.is_none() && query.value.is_some())
    {
        return Err(StatusCode::BAD_REQUEST);
    }
    let mut sql = QueryBuilder::<Sqlite>::new(
        "SELECT id, kind, raw, normalized, evidence_id, observation_id, locator
         FROM identifiers WHERE organization_id = ",
    );
    sql.push_bind(DEMO_ORGANIZATION)
        .push(" AND case_id = ")
        .push_bind(case_id);
    if let Some(kind) = kind {
        sql.push(" AND kind = ").push_bind(kind);
        if let Some(value) = query.value.as_deref() {
            let Some(normalized) = extract::normalize(kind, value) else {
                return Ok(Json(Identifiers { items: Vec::new() }));
            };
            sql.push(" AND normalized = ").push_bind(normalized);
        }
    }
    let items = sql
        .push(" ORDER BY kind, normalized, evidence_id, locator LIMIT 500")
        .build_query_as()
        .fetch_all(&state.pool)
        .await
        .map_err(database_error)?;
    Ok(Json(Identifiers { items }))
}
