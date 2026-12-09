use std::collections::BTreeMap;

use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
};
use serde::Serialize;
use uuid::Uuid;

use crate::{
    Actor, AppState, DEMO_ORGANIZATION, database_error, evidence::require_member,
    timeline_view::load_events,
};

#[derive(Serialize)]
pub(crate) struct Findings {
    findings: Vec<Finding>,
}

#[derive(Serialize)]
struct Finding {
    rule_id: &'static str,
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
    require_member(&state.pool, &case_id, &actor).await?;

    let sources = sqlx::query_as::<_, (String, String, String)>(
        "SELECT DISTINCT kind, normalized, evidence_id
         FROM identifiers WHERE organization_id = ? AND case_id = ?
         ORDER BY kind, normalized, evidence_id",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(&case_id)
    .fetch_all(&state.pool)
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
    for ((_, value), evidence_ids) in identifiers {
        if evidence_ids.len() >= 2 {
            findings.push(Finding {
                rule_id: "shared-identifier",
                summary: format!("{value} appears in {} evidence items", evidence_ids.len()),
                observed: vec![value],
                evidence_ids,
                limitations: "A shared identifier does not show common ownership.",
                review_status: "unreviewed",
            });
        }
    }
    for event in load_events(&state.pool, &case_id).await? {
        if event.offset == "unknown" {
            findings.push(Finding {
                rule_id: "timestamp-offset-unknown",
                summary: format!("{} has no explicit UTC offset", event.raw),
                observed: vec![event.raw],
                evidence_ids: vec![event.evidence_id],
                limitations: "Without an explicit offset, the timestamp cannot be placed on the UTC timeline.",
                review_status: "unreviewed",
            });
        }
    }
    Ok(Json(Findings { findings }))
}
