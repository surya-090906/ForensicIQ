use axum::{
    Json,
    extract::{Path, Query, State},
    http::StatusCode,
};
use serde::{Deserialize, Serialize};
use sqlx::{QueryBuilder, Sqlite};
use uuid::Uuid;

use super::{contains_pattern, database_error, identifiers, require_member};
use crate::{Actor, AppState, DEMO_ORGANIZATION};

#[derive(Deserialize)]
pub(crate) struct SearchQuery {
    q: Option<String>,
    evidence_id: Option<String>,
    filename: Option<String>,
    limit: Option<String>,
    after: Option<String>,
}

#[derive(Serialize)]
pub(crate) struct SearchResults {
    hits: Vec<Hit>,
    identifier_matches: Vec<identifiers::Identifier>,
    next_cursor: Option<String>,
}

#[derive(Serialize)]
struct Hit {
    evidence_id: String,
    filename: String,
    observation_id: String,
    locator: String,
    snippet: String,
    matched_terms: Vec<String>,
    observation_revision: i64,
    corrected: bool,
}

#[derive(sqlx::FromRow)]
struct Match {
    evidence_id: String,
    filename: String,
    observation_id: String,
    locator: String,
    content: String,
    observation_revision: i64,
    score: i64,
}

struct Cursor {
    score: i64,
    evidence_id: Uuid,
    locator: String,
    observation_id: Uuid,
}

impl Cursor {
    fn parse(value: &str) -> Option<Self> {
        let mut parts = value.splitn(4, '.');
        let score = parts.next()?.parse().ok()?;
        let evidence_id = Uuid::parse_str(parts.next()?).ok()?;
        let locator = String::from_utf8(hex::decode(parts.next()?).ok()?).ok()?;
        let observation_id = Uuid::parse_str(parts.next()?).ok()?;
        (score > 0).then_some(Self {
            score,
            evidence_id,
            locator,
            observation_id,
        })
    }
}

pub(crate) async fn search(
    actor: Actor,
    State(state): State<AppState>,
    Path(case_id): Path<String>,
    Query(query): Query<SearchQuery>,
) -> Result<Json<SearchResults>, StatusCode> {
    let case_id = Uuid::parse_str(&case_id)
        .map_err(|_| StatusCode::NOT_FOUND)?
        .to_string();
    require_member(&state.pool, &case_id, &actor).await?;

    let q = query.q.as_deref().unwrap_or_default().trim();
    if !(1..=200).contains(&q.chars().count()) {
        return Err(StatusCode::BAD_REQUEST);
    }
    let limit = query
        .limit
        .as_deref()
        .unwrap_or("20")
        .parse::<u16>()
        .ok()
        .filter(|limit| (1..=50).contains(limit))
        .ok_or(StatusCode::BAD_REQUEST)?;
    let after = query
        .after
        .as_deref()
        .map(|value| Cursor::parse(value).ok_or(StatusCode::BAD_REQUEST))
        .transpose()?;
    let filename_pattern = query.filename.as_deref().map(contains_pattern);
    let mut terms = Vec::new();
    for term in q
        .split_whitespace()
        .filter(|term| term.chars().count() >= 2)
        .take(8)
    {
        if !terms
            .iter()
            .any(|seen: &&str| seen.eq_ignore_ascii_case(term))
        {
            terms.push(term);
        }
    }
    let mut rows = if terms.is_empty() {
        Vec::new()
    } else {
        find_hits(
            &state,
            &case_id,
            &query,
            filename_pattern.as_deref(),
            &terms,
            after,
            limit,
        )
        .await?
    };
    let next_cursor = if rows.len() > usize::from(limit) {
        rows.pop();
        rows.last().map(|row| {
            format!(
                "{}.{}.{}.{}",
                row.score,
                row.evidence_id,
                hex::encode(&row.locator),
                row.observation_id
            )
        })
    } else {
        None
    };
    let hits = rows
        .into_iter()
        .map(|row| Hit {
            snippet: snippet(&row.content, &terms),
            evidence_id: row.evidence_id,
            filename: row.filename,
            observation_id: row.observation_id,
            locator: row.locator,
            matched_terms: terms.iter().map(|term| (*term).to_owned()).collect(),
            observation_revision: row.observation_revision,
            corrected: row.observation_revision > 0,
        })
        .collect();
    let identifier_matches = identifiers::exact_matches(
        &state.pool,
        &case_id,
        q,
        query.evidence_id.as_deref(),
        filename_pattern.as_deref(),
    )
    .await
    .map_err(database_error)?;
    Ok(Json(SearchResults {
        hits,
        identifier_matches,
        next_cursor,
    }))
}

async fn find_hits(
    state: &AppState,
    case_id: &str,
    query: &SearchQuery,
    filename_pattern: Option<&str>,
    terms: &[&str],
    after: Option<Cursor>,
    limit: u16,
) -> Result<Vec<Match>, StatusCode> {
    let mut sql = QueryBuilder::<Sqlite>::new(
        "WITH current AS (
            SELECT o.evidence_id, e.filename, o.id AS observation_id, o.locator,
                   COALESCE(r.content, o.content) AS content,
                   COALESCE(r.revision, 0) AS observation_revision
            FROM observations o JOIN evidence e
              ON (e.organization_id, e.case_id, e.id) = (o.organization_id, o.case_id, o.evidence_id)
            LEFT JOIN observation_revisions r
              ON (r.organization_id, r.case_id, r.observation_id) = (o.organization_id, o.case_id, o.id)
             AND r.revision = (
                SELECT MAX(latest.revision) FROM observation_revisions latest
                WHERE (latest.organization_id, latest.case_id, latest.observation_id)
                    = (o.organization_id, o.case_id, o.id)
             )
            WHERE o.organization_id = ",
    );
    sql.push_bind(DEMO_ORGANIZATION)
        .push(" AND o.case_id = ")
        .push_bind(case_id);
    if let Some(id) = &query.evidence_id {
        sql.push(" AND o.evidence_id = ").push_bind(id);
    }
    if let Some(pattern) = filename_pattern {
        sql.push(" AND e.filename LIKE ")
            .push_bind(pattern)
            .push(" ESCAPE '\\'");
    }
    sql.push("), ranked AS (SELECT *, 0");
    for term in terms {
        sql.push(" + (length(content) - length(replace(lower(content), ")
            .push_bind(term.to_ascii_lowercase())
            .push(", ''))) / ")
            .push_bind(term.chars().count() as i64);
    }
    sql.push(" AS score FROM current WHERE 1 = 1");
    for term in terms {
        sql.push(" AND content LIKE ")
            .push_bind(contains_pattern(term))
            .push(" ESCAPE '\\'");
    }
    sql.push(") SELECT * FROM ranked");
    if let Some(after) = after {
        sql.push(" WHERE (-score, evidence_id, locator, observation_id) > (")
            .push_bind(-after.score)
            .push(", ")
            .push_bind(after.evidence_id.to_string())
            .push(", ")
            .push_bind(after.locator)
            .push(", ")
            .push_bind(after.observation_id.to_string())
            .push(")");
    }
    sql.push(" ORDER BY score DESC, evidence_id, locator, observation_id LIMIT ")
        .push_bind(i64::from(limit) + 1)
        .build_query_as()
        .fetch_all(&state.pool)
        .await
        .map_err(database_error)
}

fn snippet(content: &str, terms: &[&str]) -> String {
    const MAX: usize = 240;
    let count = content.chars().count();
    if count <= MAX {
        return content.to_owned();
    }
    let folded = content.to_ascii_lowercase();
    let (offset, length) = terms
        .iter()
        .filter_map(|term| {
            folded
                .find(&term.to_ascii_lowercase())
                .map(|offset| (offset, term.chars().count()))
        })
        .min()
        .unwrap_or_default();
    let center = content[..offset].chars().count() + length / 2;
    let width = MAX - 2;
    let start = center.saturating_sub(width / 2).min(count - width);
    let mut result = String::new();
    if start > 0 {
        result.push('…');
    }
    result.extend(content.chars().skip(start).take(width));
    if start + width < count {
        result.push('…');
    }
    result
}
