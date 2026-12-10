use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
};
use serde::Serialize;
use sqlx::SqliteExecutor;
use uuid::Uuid;

use crate::{
    Actor, AppState, DEMO_ORGANIZATION, database_error,
    evidence::require_member,
    timeline::{Offset, ParsedTime, Precision, parse_timestamp},
    what_if::Exclusions,
};

#[derive(Serialize)]
pub(crate) struct Timeline {
    events: Vec<Event>,
}

#[derive(Serialize)]
pub(crate) struct Event {
    pub(crate) observation_id: String,
    pub(crate) evidence_id: String,
    locator: String,
    pub(crate) raw: String,
    utc: Option<String>,
    pub(crate) offset: &'static str,
    precision: &'static str,
}

#[derive(sqlx::FromRow)]
struct Observation {
    observation_id: String,
    evidence_id: String,
    locator: String,
    content: String,
}

pub(crate) async fn get_timeline(
    actor: Actor,
    State(state): State<AppState>,
    Path(case_id): Path<String>,
) -> Result<Json<Timeline>, StatusCode> {
    let case_id = Uuid::parse_str(&case_id)
        .map_err(|_| StatusCode::NOT_FOUND)?
        .to_string();
    require_member(&state.pool, &case_id, &actor).await?;

    let mut events = load_events(&state.pool, &case_id, &Exclusions::default()).await?;
    // The query supplies source order, which the stable sort preserves for ties.
    events.sort_by(|a, b| (a.utc.is_none(), &a.utc).cmp(&(b.utc.is_none(), &b.utc)));
    Ok(Json(Timeline { events }))
}

pub(crate) async fn load_events<'e>(
    executor: impl SqliteExecutor<'e>,
    case_id: &str,
    exclusions: &Exclusions,
) -> Result<Vec<Event>, StatusCode> {
    let observations = sqlx::query_as::<_, Observation>(
        "SELECT id AS observation_id, evidence_id, locator, content
         FROM observations WHERE organization_id = ? AND case_id = ?
           AND evidence_id NOT IN (SELECT value FROM json_each(?))
           AND id NOT IN (SELECT value FROM json_each(?))
         ORDER BY evidence_id, locator, id",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(case_id)
    .bind(exclusions.evidence_json())
    .bind(exclusions.observations_json())
    .fetch_all(executor)
    .await
    .map_err(database_error)?;

    let mut events = Vec::new();
    for observation in observations {
        for (raw, parsed) in timestamps(&observation.content) {
            events.push(Event {
                observation_id: observation.observation_id.clone(),
                evidence_id: observation.evidence_id.clone(),
                locator: observation.locator.clone(),
                raw: raw.to_owned(),
                utc: parsed.utc,
                offset: match parsed.offset {
                    Offset::Known => "known",
                    Offset::Unknown => "unknown",
                },
                precision: match parsed.precision {
                    Precision::Second => "second",
                    Precision::Minute => "minute",
                    Precision::Day => "day",
                },
            });
        }
    }
    Ok(events)
}

pub(crate) fn timestamps(content: &str) -> impl Iterator<Item = (&str, ParsedTime)> {
    content.char_indices().filter_map(move |(start, first)| {
        if !first.is_ascii_digit()
            || content[..start].ends_with(|c: char| c.is_alphanumeric() || matches!(c, '_' | '-'))
        {
            return None;
        }
        let rest = &content[start..];
        let date = rest.get(..10)?.as_bytes();
        if !matches!(
            date,
            [
                b'0'..=b'9',
                b'0'..=b'9',
                b'0'..=b'9',
                b'0'..=b'9',
                b'-',
                b'0'..=b'9',
                b'0'..=b'9',
                b'-',
                b'0'..=b'9',
                b'0'..=b'9'
            ]
        ) {
            return None;
        }

        // A space can join the date and clock or terminate a date-only value.
        let clock_start = if matches!(
            rest.as_bytes().get(10..14),
            Some([b' ', b'0'..=b'9', b'0'..=b'9', b':'])
        ) {
            11
        } else {
            10
        };
        let tail = &rest[clock_start..];
        let end = tail
            .find(|c: char| c.is_whitespace() || "\"'`<>\\,;=[]{}()/!?".contains(c))
            .unwrap_or(tail.len());
        let raw = rest[..clock_start + end].trim_end_matches('.');
        Some((raw, parse_timestamp(raw)?))
    })
}
