use std::collections::{BTreeMap, HashSet};

use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
};
use serde::Serialize;
use uuid::Uuid;

use crate::{
    Actor, AppState, DEMO_ORGANIZATION, database_error,
    evidence::{format_from_filename, require_member},
};

const MAX_EVIDENCE: i64 = 200;
const MAX_OBSERVATIONS: i64 = 10_000;

#[derive(Serialize)]
pub(crate) struct Authenticity {
    items: Vec<Item>,
    truncated: bool,
    limitations: &'static str,
}

#[derive(sqlx::FromRow)]
struct Evidence {
    id: String,
    filename: String,
    sha256: String,
    media_type: String,
    parse_status: String,
    size_bytes: i64,
    has_observations: bool,
    custody_events: i64,
}

#[derive(Serialize)]
struct Item {
    evidence_id: String,
    filename: String,
    status: &'static str,
    status_note: &'static str,
    exact_duplicate_of: Vec<String>,
    near_duplicates: Vec<NearDuplicate>,
    format_checks: [FormatCheck; 4],
    review_prompts: [&'static str; 2],
}

#[derive(Serialize)]
struct NearDuplicate {
    evidence_id: String,
    similarity: f64,
}

#[derive(Serialize)]
struct FormatCheck {
    check: &'static str,
    result: &'static str,
    detail: String,
}

pub(crate) async fn get_authenticity(
    actor: Actor,
    State(state): State<AppState>,
    Path(case_id): Path<String>,
) -> Result<Json<Authenticity>, StatusCode> {
    let case_id = Uuid::parse_str(&case_id)
        .map_err(|_| StatusCode::NOT_FOUND)?
        .to_string();
    let mut db = state.pool.begin().await.map_err(database_error)?;
    require_member(&mut *db, &case_id, &actor).await?;

    let mut evidence = sqlx::query_as::<_, Evidence>(
        "SELECT e.id, e.filename, e.sha256, e.media_type, e.parse_status, e.size_bytes,
                EXISTS(SELECT 1 FROM observations o
                       WHERE o.organization_id = e.organization_id AND o.case_id = e.case_id
                         AND o.evidence_id = e.id) AS has_observations,
                (SELECT COUNT(*) FROM custody_events c
                 WHERE c.organization_id = e.organization_id AND c.case_id = e.case_id
                   AND c.evidence_id = e.id) AS custody_events
         FROM evidence e WHERE e.organization_id = ? AND e.case_id = ?
         ORDER BY e.id LIMIT ?",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(&case_id)
    .bind(MAX_EVIDENCE + 1)
    .fetch_all(&mut *db)
    .await
    .map_err(database_error)?;

    let observation_count = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*) FROM (
             SELECT 1 FROM observations WHERE organization_id = ? AND case_id = ? LIMIT ?
         )",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(&case_id)
    .bind(MAX_OBSERVATIONS + 1)
    .fetch_one(&mut *db)
    .await
    .map_err(database_error)?;

    let truncated = exceeds_limits(evidence.len(), observation_count);
    evidence.truncate(MAX_EVIDENCE as usize);
    let mut contents = BTreeMap::<String, String>::new();
    if !truncated {
        let observations = sqlx::query_as::<_, (String, String)>(
            "SELECT evidence_id, content FROM observations
             WHERE organization_id = ? AND case_id = ? ORDER BY evidence_id, position, id",
        )
        .bind(DEMO_ORGANIZATION)
        .bind(&case_id)
        .fetch_all(&mut *db)
        .await
        .map_err(database_error)?;
        for (id, content) in observations {
            let text = contents.entry(id).or_default();
            text.push(' ');
            text.push_str(&content.to_lowercase());
        }
    }
    db.commit().await.map_err(database_error)?;

    let shingle_sets: BTreeMap<_, _> = contents
        .iter()
        .map(|(id, content)| (id, shingles(content)))
        .collect();
    let items = evidence
        .iter()
        .map(|item| {
            let mut exact_duplicate_of = Vec::new();
            let mut near_duplicates = Vec::new();
            for other in evidence.iter().filter(|other| other.id != item.id) {
                if item.sha256 == other.sha256 {
                    exact_duplicate_of.push(other.id.clone());
                } else if let (Some(left), Some(right)) =
                    (shingle_sets.get(&item.id), shingle_sets.get(&other.id))
                    && let Some(similarity) = near_similarity(left, right)
                {
                    near_duplicates.push(NearDuplicate {
                        evidence_id: other.id.clone(),
                        similarity,
                    });
                }
            }
            Item {
                evidence_id: item.id.clone(),
                filename: item.filename.clone(),
                status: "unresolved",
                status_note: "Authenticity needs specialist review.",
                exact_duplicate_of,
                near_duplicates,
                format_checks: format_checks(item),
                review_prompts: [
                    "Compare against an independently originated record",
                    "Check original headers or metadata with the source system",
                ],
            }
        })
        .collect();
    Ok(Json(Authenticity {
        items,
        truncated,
        limitations: "Near-duplicates are leads, not proof of copying. Matching hashes indicate byte equality only.",
    }))
}

fn exceeds_limits(evidence: usize, observations: i64) -> bool {
    evidence > MAX_EVIDENCE as usize || observations > MAX_OBSERVATIONS
}

type Shingles<'a> = HashSet<[&'a str; 3]>;

fn shingles(content: &str) -> Shingles<'_> {
    let words: Vec<_> = content
        .split(|character: char| !character.is_alphanumeric())
        .filter(|word| !word.is_empty())
        .collect();
    words
        .windows(3)
        .map(|words| [words[0], words[1], words[2]])
        .collect()
}

fn near_similarity(left: &Shingles<'_>, right: &Shingles<'_>) -> Option<f64> {
    let shared = left.intersection(right).count();
    let union = left.len() + right.len() - shared;
    (union > 0 && shared * 5 >= union * 4)
        .then(|| ((shared as f64 / union as f64) * 100.0).round() / 100.0)
}

fn format_checks(item: &Evidence) -> [FormatCheck; 4] {
    let extension_matches = format_from_filename(&item.filename)
        .is_ok_and(|format| format.media_type() == item.media_type);
    let check = |check, ok, detail| FormatCheck {
        check,
        result: if ok { "ok" } else { "attention" },
        detail,
    };
    [
        check(
            "extension_vs_media_type",
            extension_matches,
            format!(
                "Filename: {}. Recorded media type: {}.",
                item.filename, item.media_type
            ),
        ),
        check(
            "parse_status",
            item.parse_status == "parsed",
            item.parse_status.clone(),
        ),
        check(
            "size_vs_observation_count",
            (item.size_bytes > 0) == item.has_observations,
            format!(
                "{} bytes, {} observations.",
                item.size_bytes,
                if item.has_observations {
                    "one or more"
                } else {
                    "zero"
                }
            ),
        ),
        check(
            "custody_events",
            item.custody_events > 0,
            format!("{} recorded custody events.", item.custody_events),
        ),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn comparison_limits_include_the_boundary() {
        assert!(!exceeds_limits(200, 10_000));
        assert!(exceeds_limits(201, 10_000));
        assert!(exceeds_limits(200, 10_001));
    }

    #[test]
    fn recorded_media_type_can_disagree_with_extension() {
        let mut item = Evidence {
            id: String::new(),
            filename: "record.txt".to_owned(),
            sha256: String::new(),
            media_type: "application/json".to_owned(),
            parse_status: "parsed".to_owned(),
            size_bytes: 12,
            has_observations: true,
            custody_events: 2,
        };
        let [extension, ..] = format_checks(&item);
        assert_eq!(extension.result, "attention");
        item.media_type = "text/plain".to_owned();
        let [extension, ..] = format_checks(&item);
        assert_eq!(extension.result, "ok");
    }
}
