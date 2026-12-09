use std::collections::{BTreeMap, BTreeSet};

use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
};
use serde::Serialize;
use uuid::Uuid;

use crate::{Actor, AppState, DEMO_ORGANIZATION, database_error, evidence::require_member};

#[derive(Serialize)]
pub(crate) struct Graph {
    nodes: Vec<Node>,
    edges: Vec<Edge>,
}

#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
enum Node {
    Evidence {
        id: String,
        label: String,
    },
    Identifier {
        id: String,
        label: String,
        shared: bool,
    },
}

#[derive(Serialize)]
struct Edge {
    source: String,
    target: String,
    observation_id: String,
    locator: String,
}

pub(crate) async fn get_graph(
    actor: Actor,
    State(state): State<AppState>,
    Path(case_id): Path<String>,
) -> Result<Json<Graph>, StatusCode> {
    let case_id = Uuid::parse_str(&case_id)
        .map_err(|_| StatusCode::NOT_FOUND)?
        .to_string();
    require_member(&state.pool, &case_id, &actor).await?;

    let sources = sqlx::query_as::<_, (String, String, String, String, String)>(
        "SELECT DISTINCT kind, normalized, evidence_id, observation_id, locator
         FROM identifiers WHERE organization_id = ? AND case_id = ?
         ORDER BY kind, normalized, evidence_id, locator, observation_id",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(&case_id)
    .fetch_all(&state.pool)
    .await
    .map_err(database_error)?;
    let evidence = sqlx::query_as::<_, (String, String)>(
        "SELECT id, filename FROM evidence WHERE organization_id = ? AND case_id = ? ORDER BY id",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(&case_id)
    .fetch_all(&state.pool)
    .await
    .map_err(database_error)?;

    let mut nodes: Vec<_> = evidence
        .into_iter()
        .map(|(id, label)| Node::Evidence {
            id: format!("evidence:{id}"),
            label,
        })
        .collect();
    let mut identifiers = BTreeMap::<_, BTreeSet<_>>::new();
    let mut edges = Vec::new();
    for (kind, label, evidence_id, observation_id, locator) in sources {
        let source = format!("evidence:{evidence_id}");
        let target = format!("identifier:{kind}:{label}");
        identifiers
            .entry((kind, label))
            .or_default()
            .insert(evidence_id);
        edges.push(Edge {
            source,
            target,
            observation_id,
            locator,
        });
    }
    nodes.extend(
        identifiers
            .into_iter()
            .map(|((kind, label), evidence_ids)| Node::Identifier {
                id: format!("identifier:{kind}:{label}"),
                label,
                shared: evidence_ids.len() >= 2,
            }),
    );
    Ok(Json(Graph { nodes, edges }))
}
