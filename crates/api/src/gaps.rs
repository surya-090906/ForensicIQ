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
    independence::HASH_LIMITATIONS, timeline_view::load_events,
};

#[derive(Serialize)]
pub(crate) struct Gaps {
    gaps: Vec<Gap>,
}

#[derive(Serialize)]
struct Gap {
    rule_id: &'static str,
    subject_kind: &'static str,
    subject_id: String,
    summary: &'static str,
    suggested_next_step: &'static str,
    limitations: &'static str,
    review_status: &'static str,
}

pub(crate) async fn get_gaps(
    actor: Actor,
    State(state): State<AppState>,
    Path(case_id): Path<String>,
) -> Result<Json<Gaps>, StatusCode> {
    let case_id = Uuid::parse_str(&case_id)
        .map_err(|_| StatusCode::NOT_FOUND)?
        .to_string();
    let mut db = state.pool.begin().await.map_err(database_error)?;
    require_member(&mut *db, &case_id, &actor).await?;

    let claims = sqlx::query_as::<_, (String, String, String, i64, String)>(
        "SELECT c.id, c.kind, c.status, COUNT(DISTINCT e.sha256),
                COALESCE((
                    SELECT r.decision FROM claim_reviews r
                    WHERE r.organization_id = c.organization_id AND r.case_id = c.case_id
                      AND r.claim_id = c.id
                    ORDER BY r.sequence DESC LIMIT 1
                ), '')
         FROM claims c
         LEFT JOIN claim_sources s ON s.organization_id = c.organization_id
           AND s.case_id = c.case_id AND s.claim_id = c.id AND s.role = 'supports'
         LEFT JOIN observations o ON o.organization_id = s.organization_id
           AND o.case_id = s.case_id AND o.id = s.observation_id
         LEFT JOIN evidence e ON e.organization_id = o.organization_id
           AND e.case_id = o.case_id AND e.id = o.evidence_id
         WHERE c.organization_id = ? AND c.case_id = ?
         GROUP BY c.id",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(&case_id)
    .fetch_all(&mut *db)
    .await
    .map_err(database_error)?;
    let transactions = sqlx::query_as::<_, (String, i64, i64)>(
        "SELECT t.id, COUNT(*), COUNT(DISTINCT e.sha256)
         FROM transactions t
         JOIN transaction_sources s ON s.organization_id = t.organization_id
           AND s.case_id = t.case_id AND s.transaction_id = t.id
         JOIN observations o ON o.organization_id = s.organization_id
           AND o.case_id = s.case_id AND o.id = s.observation_id
         JOIN evidence e ON e.organization_id = o.organization_id
           AND e.case_id = o.case_id AND e.id = o.evidence_id
         WHERE t.organization_id = ? AND t.case_id = ?
         GROUP BY t.id",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(&case_id)
    .fetch_all(&mut *db)
    .await
    .map_err(database_error)?;
    let events = load_events(&mut *db, &case_id).await?;
    db.commit().await.map_err(database_error)?;

    let mut gaps = Vec::new();
    let mut add =
        |rule_id, subject_kind, subject_id: &str, summary, suggested_next_step, limitations| {
            gaps.push(Gap {
                rule_id,
                subject_kind,
                subject_id: subject_id.to_owned(),
                summary,
                suggested_next_step,
                limitations,
                review_status: "unreviewed",
            });
        };
    for (id, kind, status, hashes, decision) in claims {
        if hashes == 1 && decision != "reject" {
            add(
                "single-source-claim",
                "claim",
                &id,
                "All supporting sources belong to one byte group.",
                "Obtain an independently originated record from the complainant or through an authorized request.",
                HASH_LIMITATIONS,
            );
        }
        if hashes == 0 && kind == "observation" {
            add(
                "claim-without-support",
                "claim",
                &id,
                "The observation claim has no linked supporting source.",
                "Review the existing case evidence and link a supporting observation if available.",
                "This check only considers supporting links recorded in the case.",
            );
        }
        if status == "stale" {
            add(
                "stale-claim-awaiting-revalidation",
                "claim",
                &id,
                "The claim is stale and awaits revalidation.",
                "Review the current source revisions and revalidate the claim if supported.",
                "Staleness signals a source revision requiring review.",
            );
        }
    }

    let mut known_offsets = BTreeMap::<_, bool>::new();
    for event in events {
        *known_offsets.entry(event.evidence_id).or_default() |= event.offset != "unknown";
    }
    for (id, has_known_offset) in known_offsets {
        if !has_known_offset {
            add(
                "unknown-timezone-evidence",
                "evidence",
                &id,
                "All timeline events for this evidence have unknown UTC offsets.",
                "Obtain the original headers or timezone from the source system through an authorized request, or ask the complainant for any originals they already hold.",
                "Without a known offset, these events cannot be placed on the UTC timeline.",
            );
        }
    }

    for (id, source_count, hashes) in transactions {
        if source_count == 1 {
            add(
                "transaction-single-source",
                "transaction",
                &id,
                "The canonical transaction has one linked source.",
                "Obtain a second record such as the bank statement from the complainant or through an authorized request.",
                "The source count measures the observation links recorded for this transaction.",
            );
        }
        if hashes == 1 {
            add(
                "transaction-copies-only",
                "transaction",
                &id,
                "All transaction sources belong to one byte group.",
                "Obtain an independently originated transaction record from the complainant or through an authorized request.",
                HASH_LIMITATIONS,
            );
        }
    }

    gaps.sort_unstable_by(|a, b| (a.rule_id, &a.subject_id).cmp(&(b.rule_id, &b.subject_id)));
    Ok(Json(Gaps { gaps }))
}
