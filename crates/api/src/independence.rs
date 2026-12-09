use std::collections::BTreeMap;

use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
};
use serde::Serialize;
use uuid::Uuid;

use crate::{Actor, AppState, DEMO_ORGANIZATION, database_error, evidence::require_member};

pub(crate) const HASH_LIMITATIONS: &str =
    "Matching hashes indicate byte equality. Hashes cannot establish truth or independent origin.";

#[derive(Serialize)]
pub(crate) struct Independence {
    groups: Vec<Group>,
    independent_group_count: usize,
    limitations: String,
}

#[derive(Serialize)]
struct Group {
    sha256: String,
    evidence_ids: Vec<String>,
    filenames: Vec<String>,
    copies: usize,
    independent_origin: &'static str,
}

pub(crate) async fn get_independence(
    actor: Actor,
    State(state): State<AppState>,
    Path(case_id): Path<String>,
) -> Result<Json<Independence>, StatusCode> {
    let case_id = Uuid::parse_str(&case_id)
        .map_err(|_| StatusCode::NOT_FOUND)?
        .to_string();
    require_member(&state.pool, &case_id, &actor).await?;

    let evidence = sqlx::query_as::<_, (String, String, String)>(
        "SELECT sha256, id, filename FROM evidence
         WHERE organization_id = ? AND case_id = ? ORDER BY id",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(&case_id)
    .fetch_all(&state.pool)
    .await
    .map_err(database_error)?;

    let mut hashes = BTreeMap::<_, Vec<_>>::new();
    for (sha256, id, filename) in evidence {
        hashes.entry(sha256).or_default().push((id, filename));
    }
    let independent_group_count = hashes.len();
    let groups = hashes
        .into_iter()
        .map(|(sha256, items)| {
            let copies = items.len();
            let (evidence_ids, filenames) = items.into_iter().unzip();
            Group {
                sha256,
                evidence_ids,
                filenames,
                copies,
                independent_origin: "unverified",
            }
        })
        .collect();
    Ok(Json(Independence {
        groups,
        independent_group_count,
        limitations: format!(
            "The group count measures distinct bytes (origin not verified). {HASH_LIMITATIONS}"
        ),
    }))
}
