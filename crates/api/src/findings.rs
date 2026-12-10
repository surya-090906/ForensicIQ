use std::collections::BTreeMap;

use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
};
use serde::Serialize;

use crate::evidence::identifiers::{display_value, subject_id};
use sqlx::SqliteConnection;
use uuid::Uuid;

use crate::{
    Actor, AppState, DEMO_ORGANIZATION, database_error, evidence::require_member,
    timeline_view::load_events, what_if::Exclusions,
};

#[derive(Serialize)]
pub(crate) struct Findings {
    pub(crate) findings: Vec<Finding>,
}

#[derive(Serialize)]
pub(crate) struct Finding {
    #[serde(skip)]
    pub(crate) subject: String,
    pub(crate) rule_id: &'static str,
    summary: String,
    observed: Vec<String>,
    evidence_ids: Vec<String>,
    limitations: &'static str,
    review_status: &'static str,
}

pub(crate) async fn get_findings(
    actor: Actor,
    State(state): State<AppState>,
    Path(case_id): Path<String>,
) -> Result<Json<Findings>, StatusCode> {
    let case_id = Uuid::parse_str(&case_id)
        .map_err(|_| StatusCode::NOT_FOUND)?
        .to_string();
    let mut db = state.pool.begin().await.map_err(database_error)?;
    require_member(&mut *db, &case_id, &actor).await?;
    let result = load_findings(&mut db, &case_id, &Exclusions::default()).await?;
    db.commit().await.map_err(database_error)?;
    Ok(Json(result))
}

pub(crate) async fn load_findings(
    db: &mut SqliteConnection,
    case_id: &str,
    exclusions: &Exclusions,
) -> Result<Findings, StatusCode> {
    let sources = sqlx::query_as::<_, (String, String, String)>(
        "SELECT DISTINCT kind, normalized, evidence_id
         FROM identifiers WHERE organization_id = ? AND case_id = ?
           AND evidence_id NOT IN (SELECT value FROM json_each(?))
           AND observation_id NOT IN (SELECT value FROM json_each(?))
         ORDER BY kind, normalized, evidence_id",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(case_id)
    .bind(exclusions.evidence_json())
    .bind(exclusions.observations_json())
    .fetch_all(&mut *db)
    .await
    .map_err(database_error)?;

    let mut identifiers = BTreeMap::<_, Vec<_>>::new();
    for (kind, normalized, evidence_id) in sources {
        identifiers
            .entry((kind, normalized))
            .or_default()
            .push(evidence_id);
    }
    let mut findings = Vec::new();
    for ((kind, value), evidence_ids) in identifiers {
        if evidence_ids.len() >= 2 {
            let subject = subject_id(&kind, &value);
            let value = display_value(&kind, &value);
            findings.push(Finding {
                rule_id: "shared-identifier",
                subject,
                summary: format!("{value} appears in {} evidence items", evidence_ids.len()),
                observed: vec![value],
                evidence_ids,
                limitations: "A shared identifier does not show common ownership.",
                review_status: "unreviewed",
            });
        }
    }
    for event in load_events(db, case_id, exclusions).await? {
        if event.offset == "unknown" {
            findings.push(Finding {
                rule_id: "timestamp-offset-unknown",
                subject: format!("observation:{}:{}", event.observation_id, event.raw),
                summary: format!("{} has no explicit UTC offset", event.raw),
                observed: vec![event.raw],
                evidence_ids: vec![event.evidence_id],
                limitations: "Without an explicit offset, the timestamp cannot be placed on the UTC timeline.",
                review_status: "unreviewed",
            });
        }
    }
    Ok(Findings { findings })
}
