use std::collections::{BTreeMap, BTreeSet};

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
    what_if::Exclusions,
};

#[derive(Serialize)]
pub(crate) struct Graph {
    nodes: Vec<Node>,
    edges: Vec<Edge>,
}

impl Graph {
    pub(crate) fn node_states(&self) -> BTreeMap<&str, bool> {
        self.nodes
            .iter()
            .map(|node| match node {
                Node::Evidence { id, .. } => (id.as_str(), false),
                Node::Identifier { id, shared, .. } => (id.as_str(), *shared),
            })
            .collect()
    }

    pub(crate) fn edge_count(&self) -> usize {
        self.edges.len()
    }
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
    let mut db = state.pool.begin().await.map_err(database_error)?;
    require_member(&mut *db, &case_id, &actor).await?;
    let result = load_graph(&mut db, &case_id, &Exclusions::default()).await?;
    db.commit().await.map_err(database_error)?;
    Ok(Json(result))
}

pub(crate) async fn load_graph(
    db: &mut SqliteConnection,
    case_id: &str,
    exclusions: &Exclusions,
) -> Result<Graph, StatusCode> {
    let sources = sqlx::query_as::<_, (String, String, String, String, String)>(
        "SELECT DISTINCT kind, normalized, evidence_id, observation_id, locator
         FROM identifiers WHERE organization_id = ? AND case_id = ?
           AND evidence_id NOT IN (SELECT value FROM json_each(?))
           AND observation_id NOT IN (SELECT value FROM json_each(?))
         ORDER BY kind, normalized, evidence_id, locator, observation_id",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(case_id)
    .bind(exclusions.evidence_json())
    .bind(exclusions.observations_json())
    .fetch_all(&mut *db)
    .await
    .map_err(database_error)?;
    let evidence = sqlx::query_as::<_, (String, String)>(
        "SELECT id, filename FROM evidence WHERE organization_id = ? AND case_id = ?
           AND id NOT IN (SELECT value FROM json_each(?))
         ORDER BY id",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(case_id)
    .bind(exclusions.evidence_json())
    .fetch_all(db)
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
        let target = subject_id(&kind, &label);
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
                id: subject_id(&kind, &label),
                label: display_value(&kind, &label),
                shared: evidence_ids.len() >= 2,
            }),
    );
    Ok(Graph { nodes, edges })
}
