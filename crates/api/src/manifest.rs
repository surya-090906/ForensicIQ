use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
};
use serde::Serialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use crate::{
    Actor, AppState, DEMO_ORGANIZATION, audit, database_error, evidence::require_member,
    tasks::scoped_id,
};

#[derive(Serialize, sqlx::FromRow)]
struct Original {
    id: String,
    filename: String,
    media_type: String,
    size_bytes: i64,
    sha256: String,
    #[serde(skip)]
    storage_key: String,
}

impl Original {
    async fn integrity(&self, state: &AppState) -> &'static str {
        match state.store.sha256(self.storage_key.clone()).await {
            Ok(Some(hash)) if hash == self.sha256 => "verified",
            Ok(_) => "mismatch",
            Err(_) => "missing",
        }
    }
}

#[derive(Serialize)]
struct Item {
    #[serde(flatten)]
    original: Original,
    custody_event_count: i64,
    parser_versions: Vec<String>,
    integrity: &'static str,
}

fn manifest_hash(items: &[Item]) -> String {
    let mut hash = Sha256::new();
    for item in items {
        let original = &item.original;
        for field in [
            original.id.as_str(),
            &original.filename,
            &original.media_type,
            &original.size_bytes.to_string(),
            &original.sha256,
            &item.custody_event_count.to_string(),
            &item.parser_versions.len().to_string(),
        ]
        .into_iter()
        .chain(item.parser_versions.iter().map(String::as_str))
        .chain([item.integrity])
        {
            hash.update(field.len().to_string());
            hash.update(b":");
            hash.update(field.as_bytes());
        }
    }
    hex::encode(hash.finalize())
}

pub(crate) async fn get(
    actor: Actor,
    State(state): State<AppState>,
    Path(case_id): Path<String>,
) -> Result<Json<Value>, StatusCode> {
    let case_id = scoped_id(&case_id)?;
    let mut tx = state.pool.begin().await.map_err(database_error)?;
    require_member(&mut *tx, &case_id, &actor).await?;
    let originals = sqlx::query_as::<_, Original>(
        "SELECT id, filename, media_type, size_bytes, sha256, storage_key FROM evidence
         WHERE organization_id = ? AND case_id = ? ORDER BY created_at, id",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(&case_id)
    .fetch_all(&mut *tx)
    .await
    .map_err(database_error)?;
    let mut items = Vec::with_capacity(originals.len());
    for original in originals {
        let custody_event_count = sqlx::query_scalar(
            "SELECT COUNT(*) FROM custody_events
             WHERE organization_id = ? AND case_id = ? AND evidence_id = ?",
        )
        .bind(DEMO_ORGANIZATION)
        .bind(&case_id)
        .bind(&original.id)
        .fetch_one(&mut *tx)
        .await
        .map_err(database_error)?;
        let parser_versions = sqlx::query_scalar(
            "SELECT DISTINCT parser_version FROM observations
             WHERE organization_id = ? AND case_id = ? AND evidence_id = ?
             ORDER BY parser_version",
        )
        .bind(DEMO_ORGANIZATION)
        .bind(&case_id)
        .bind(&original.id)
        .fetch_all(&mut *tx)
        .await
        .map_err(database_error)?;
        let integrity = original.integrity(&state).await;
        items.push(Item {
            original,
            custody_event_count,
            parser_versions,
            integrity,
        });
    }
    let audit = audit::verify_chain(&mut tx, &case_id).await?;
    let generated_at: String = sqlx::query_scalar("SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now')")
        .fetch_one(&mut *tx)
        .await
        .map_err(database_error)?;
    tx.commit().await.map_err(database_error)?;
    Ok(Json(json!({
        "items": items,
        "all_verified": items.iter().all(|item| item.integrity == "verified"),
        "manifest_sha256": manifest_hash(&items),
        "generated_at": generated_at,
        "audit": { "last_sequence": audit.last_sequence, "chain_valid": audit.failure.is_none() },
    })))
}

#[derive(Serialize, sqlx::FromRow)]
struct CustodyEntry {
    sequence: i64,
    kind: String,
    actor_id: String,
    recorded_at: String,
}

pub(crate) async fn draft(
    actor: Actor,
    State(state): State<AppState>,
    Path((case_id, evidence_id)): Path<(String, String)>,
) -> Result<(StatusCode, Json<Value>), StatusCode> {
    let case_id = scoped_id(&case_id)?;
    require_member(&state.pool, &case_id, &actor).await?;
    let evidence_id = scoped_id(&evidence_id)?;
    let original = sqlx::query_as::<_, Original>(
        "SELECT id, filename, media_type, size_bytes, sha256, storage_key FROM evidence
         WHERE organization_id = ? AND case_id = ? AND id = ?",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(&case_id)
    .bind(&evidence_id)
    .fetch_optional(&state.pool)
    .await
    .map_err(database_error)?
    .ok_or(StatusCode::NOT_FOUND)?;
    if !matches!(actor, Actor::Investigator) {
        return Err(StatusCode::FORBIDDEN);
    }
    let integrity = original.integrity(&state).await;
    if integrity != "verified" {
        return Ok((
            StatusCode::CONFLICT,
            Json(json!({ "integrity": integrity })),
        ));
    }
    let custody = sqlx::query_as::<_, CustodyEntry>(
        "SELECT sequence, kind, actor_id, recorded_at FROM custody_events
         WHERE organization_id = ? AND case_id = ? AND evidence_id = ? ORDER BY sequence",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(&case_id)
    .bind(&evidence_id)
    .fetch_all(&state.pool)
    .await
    .map_err(database_error)?;
    let collected = custody
        .iter()
        .find(|event| event.kind == "collected")
        .ok_or(StatusCode::INTERNAL_SERVER_ERROR)?;

    let mut tx = state
        .pool
        .begin_with("BEGIN IMMEDIATE")
        .await
        .map_err(database_error)?;
    require_member(&mut *tx, &case_id, &actor).await?;
    audit::record(
        &mut tx,
        &case_id,
        actor.id(),
        "certificate.draft_generated",
        "evidence",
        &evidence_id,
        &format!("sha256={}", original.sha256),
    )
    .await?;
    tx.commit().await.map_err(database_error)?;
    Ok((
        StatusCode::OK,
        Json(json!({
            "draft": true,
            "status": "draft_not_issued",
            "part_a": {
                "description_of_record": format!("{} ({}, {} bytes)", original.filename, original.media_type, original.size_bytes),
                "hash_algorithm": "SHA-256",
                "hash_value": original.sha256,
                "collected_at": collected.recorded_at,
                "collected_by": collected.actor_id,
                "custody_events": custody,
                "source_notes": "Synthetic or authorized evidence only",
            },
            "part_b": { "status": "to_be_completed_by_authorized_expert", "fields": [] },
            "notices": [
                "This is a drafting aid. It is not a certificate and has not been signed.",
                "Section 63(4) BSA certificates require completion by authorized persons; legal review is required.",
                "ForensicIQ does not certify admissibility.",
            ],
        })),
    ))
}
