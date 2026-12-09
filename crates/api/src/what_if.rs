use std::collections::BTreeSet;

use axum::{
    Json,
    extract::{Path, State, rejection::JsonRejection},
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::SqliteConnection;
use uuid::Uuid;

use crate::{
    Actor, AppState, DEMO_ORGANIZATION, claims::load_claim_support, database_error,
    evidence::require_member, findings::load_findings, gaps::load_gaps, graph::load_graph,
    transactions::source_counts,
};

#[derive(Default, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Exclusions {
    exclude_evidence_ids: Vec<String>,
    exclude_observation_ids: Vec<String>,
}

impl Exclusions {
    pub(crate) fn evidence_json(&self) -> String {
        json!(self.exclude_evidence_ids).to_string()
    }

    pub(crate) fn observations_json(&self) -> String {
        json!(self.exclude_observation_ids).to_string()
    }

    async fn validate(&self, db: &mut SqliteConnection, case_id: &str) -> Result<(), StatusCode> {
        let invalid = StatusCode::UNPROCESSABLE_ENTITY;
        if self.exclude_evidence_ids.len() > 50
            || self.exclude_observation_ids.len() > 50
            || (self.exclude_evidence_ids.is_empty() && self.exclude_observation_ids.is_empty())
        {
            return Err(invalid);
        }
        let valid: bool = sqlx::query_scalar(
            "SELECT NOT EXISTS (
                 SELECT value FROM json_each(?3)
                 EXCEPT
                 SELECT id FROM evidence WHERE organization_id = ?1 AND case_id = ?2
             ) AND NOT EXISTS (
                 SELECT value FROM json_each(?4)
                 EXCEPT
                 SELECT id FROM observations WHERE organization_id = ?1 AND case_id = ?2
             )",
        )
        .bind(DEMO_ORGANIZATION)
        .bind(case_id)
        .bind(self.evidence_json())
        .bind(self.observations_json())
        .fetch_one(db)
        .await
        .map_err(database_error)?;
        valid.then_some(()).ok_or(invalid)
    }
}

pub(crate) async fn post_what_if(
    actor: Actor,
    State(state): State<AppState>,
    Path(case_id): Path<String>,
    input: Result<Json<Exclusions>, JsonRejection>,
) -> Result<Json<Value>, Response> {
    let case_id = Uuid::parse_str(&case_id)
        .map_err(|_| StatusCode::NOT_FOUND.into_response())?
        .to_string();
    let mut db = state
        .pool
        .begin()
        .await
        .map_err(|error| database_error(error).into_response())?;
    require_member(&mut *db, &case_id, &actor)
        .await
        .map_err(IntoResponse::into_response)?;
    let Json(exclusions) = input.map_err(IntoResponse::into_response)?;
    let result = compare(&mut db, &case_id, exclusions)
        .await
        .map_err(IntoResponse::into_response)?;
    db.commit()
        .await
        .map_err(|error| database_error(error).into_response())?;
    Ok(Json(result))
}

async fn compare(
    db: &mut SqliteConnection,
    case_id: &str,
    exclusions: Exclusions,
) -> Result<Value, StatusCode> {
    exclusions.validate(db, case_id).await?;
    let (last_audit_sequence, claims_version_sum) = sqlx::query_as::<_, (i64, i64)>(
        "SELECT
             (SELECT COALESCE(MAX(sequence), 0) FROM audit_events
              WHERE organization_id = ?1 AND case_id = ?2),
             (SELECT COALESCE(SUM(version), 0) FROM claims
              WHERE organization_id = ?1 AND case_id = ?2)",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(case_id)
    .fetch_one(&mut *db)
    .await
    .map_err(database_error)?;

    let baseline = Exclusions::default();
    let before_graph = load_graph(db, case_id, &baseline).await?;
    let after_graph = load_graph(db, case_id, &exclusions).await?;
    let before_nodes = before_graph.node_states();
    let after_nodes = after_graph.node_states();
    let nodes_removed: Vec<_> = before_nodes
        .keys()
        .filter(|id| !after_nodes.contains_key(*id))
        .collect();
    let nodes_no_longer_shared: Vec<_> = before_nodes
        .iter()
        .filter_map(|(id, shared)| (*shared && after_nodes.get(id) == Some(&false)).then_some(id))
        .collect();

    let before_findings = load_findings(db, case_id, &baseline).await?;
    let after_findings = load_findings(db, case_id, &exclusions).await?;
    let findings = rule_diff(
        before_findings
            .findings
            .iter()
            .map(|f| (f.rule_id, f.subject.as_str())),
        after_findings
            .findings
            .iter()
            .map(|f| (f.rule_id, f.subject.as_str())),
    );

    let before_transactions = source_counts(db, case_id, &baseline).await?;
    let after_transactions = source_counts(db, case_id, &exclusions).await?;
    let before_gaps = load_gaps(db, case_id, &baseline, &before_transactions).await?;
    let after_gaps = load_gaps(db, case_id, &exclusions, &after_transactions).await?;
    let gaps = rule_diff(
        before_gaps
            .gaps
            .iter()
            .map(|g| (g.rule_id, g.subject_id.as_str())),
        after_gaps
            .gaps
            .iter()
            .map(|g| (g.rule_id, g.subject_id.as_str())),
    );

    // Both queries retain the same canonical IDs in the same order.
    let transactions: Vec<_> = before_transactions
        .into_iter()
        .zip(after_transactions)
        .filter(|((_, before, _), (_, after, _))| before != after)
        .map(|((id, before, _), (_, after, _))| {
            json!({
                "transaction_id": id,
                "source_count_before": before,
                "source_count_after": after,
                "would_be_unsupported": after == 0
            })
        })
        .collect();

    let before_claims = load_claim_support(db, case_id, &baseline).await?;
    let after_claims = load_claim_support(db, case_id, &exclusions).await?;
    let claims: Vec<_> = before_claims
        .into_iter()
        .zip(after_claims)
        .filter(|(before, after)| before.sources != after.sources)
        .map(|(before, after)| {
            json!({
                "claim_id": after.id,
                "proposition": after.proposition,
                "would_lose_support": before.supporting_sources > after.supporting_sources,
                "remaining_supporting_sources": after.supporting_sources,
                "would_have_no_support_left": after.supporting_sources == 0
            })
        })
        .collect();

    Ok(json!({
        "baseline_version": {
            "last_audit_sequence": last_audit_sequence,
            "claims_version_sum": claims_version_sum
        },
        "exclusions": exclusions,
        "diff": {
            "graph": {
                "nodes_removed": nodes_removed,
                "nodes_no_longer_shared": nodes_no_longer_shared,
                "edges_removed": before_graph.edge_count() - after_graph.edge_count()
            },
            "findings": findings,
            "gaps": gaps,
            "claims": claims,
            "transactions": transactions,
            "recovery_unaffected": true
        },
        "notice": "Hypothetical: nothing was changed and no finding was altered."
    }))
}

fn rule_diff<'a>(
    before: impl Iterator<Item = (&'a str, &'a str)>,
    after: impl Iterator<Item = (&'a str, &'a str)>,
) -> Value {
    let before: BTreeSet<_> = before.collect();
    let after: BTreeSet<_> = after.collect();
    let entry = |(rule_id, subject)| json!({"rule_id": rule_id, "subject": subject});
    json!({
        "removed": before.difference(&after).copied().map(entry).collect::<Vec<_>>(),
        "added": after.difference(&before).copied().map(entry).collect::<Vec<_>>()
    })
}
