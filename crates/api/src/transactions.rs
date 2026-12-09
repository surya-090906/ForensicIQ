use std::collections::HashMap;

use axum::{
    Json,
    extract::{Path, State, rejection::JsonRejection},
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde::{Deserialize, Serialize};
use sqlx::SqliteConnection;
use uuid::Uuid;

use crate::{
    Actor, AppState, DEMO_ORGANIZATION, database_error, evidence::require_member,
    what_if::Exclusions,
};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct CreateTransaction {
    provider: String,
    provider_reference: String,
    amount_minor: i64,
    currency: String,
    direction: String,
    occurred_at: Option<String>,
    observation_id: String,
}

#[derive(Serialize, sqlx::FromRow)]
struct Transaction {
    id: String,
    provider: String,
    provider_reference: String,
    amount_minor: i64,
    currency: String,
    direction: String,
    occurred_at: Option<String>,
    created_by: String,
    created_at: String,
}

#[derive(Serialize, sqlx::FromRow)]
struct Source {
    #[serde(skip)]
    transaction_id: String,
    observation_id: String,
    evidence_id: String,
    locator: String,
}

#[derive(Serialize)]
pub(crate) struct TransactionWithSources {
    #[serde(flatten)]
    transaction: Transaction,
    sources: Vec<Source>,
    source_count: usize,
}

impl TransactionWithSources {
    fn new(transaction: Transaction, sources: Vec<Source>) -> Self {
        Self {
            transaction,
            source_count: sources.len(),
            sources,
        }
    }
}

#[derive(Serialize, sqlx::FromRow)]
pub(crate) struct ReconciliationException {
    id: String,
    provider: String,
    provider_reference: String,
    reason: String,
    status: String,
    detail: String,
    created_at: String,
}

#[derive(Serialize)]
pub(crate) struct Ledger {
    transactions: Vec<TransactionWithSources>,
    open_exceptions: Vec<ReconciliationException>,
}

pub(crate) async fn create_transaction(
    actor: Actor,
    State(state): State<AppState>,
    Path(case_id): Path<String>,
    input: Result<Json<CreateTransaction>, JsonRejection>,
) -> Result<(StatusCode, Json<TransactionWithSources>), Response> {
    let case_id = Uuid::parse_str(&case_id)
        .map_err(|_| StatusCode::NOT_FOUND.into_response())?
        .to_string();
    require_member(&state.pool, &case_id, &actor)
        .await
        .map_err(IntoResponse::into_response)?;
    if !matches!(actor, Actor::Investigator) {
        return Err(StatusCode::FORBIDDEN.into_response());
    }

    let Json(input) = input.map_err(IntoResponse::into_response)?;
    let provider = input.provider.trim();
    let provider_reference = input.provider_reference.trim();
    let currency = input.currency.trim().to_ascii_uppercase();
    let direction = input.direction.trim();
    let occurred_at = input.occurred_at.as_deref().map(str::trim);
    let observation_id = input.observation_id.trim();
    let invalid = StatusCode::UNPROCESSABLE_ENTITY;
    if !(1..=100).contains(&provider.chars().count())
        || !(1..=100).contains(&provider_reference.chars().count())
        || !(1..=1_000_000_000_000).contains(&input.amount_minor)
        || currency.len() != 3
        || !currency.bytes().all(|byte| byte.is_ascii_uppercase())
        || !matches!(direction, "debit" | "credit")
    {
        return Err(invalid.into_response());
    }

    let db_error = |error| database_error(error).into_response();
    let mut db = state
        .pool
        .begin_with("BEGIN IMMEDIATE")
        .await
        .map_err(db_error)?;
    let observation_exists: bool = sqlx::query_scalar(
        "SELECT EXISTS (
             SELECT 1 FROM observations WHERE organization_id = ? AND case_id = ? AND id = ?
         )",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(&case_id)
    .bind(observation_id)
    .fetch_one(&mut *db)
    .await
    .map_err(db_error)?;
    if !observation_exists {
        return Err(invalid.into_response());
    }

    let existing = sqlx::query_as::<_, Transaction>(
        "SELECT id, provider, provider_reference, amount_minor, currency, direction,
                occurred_at, created_by, created_at
         FROM transactions
         WHERE organization_id = ? AND case_id = ? AND provider = ? AND provider_reference = ?",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(&case_id)
    .bind(provider)
    .bind(provider_reference)
    .fetch_optional(&mut *db)
    .await
    .map_err(db_error)?;

    let (status, transaction) = if let Some(existing) = existing {
        let differences: Vec<_> = [
            ("amount_minor", existing.amount_minor != input.amount_minor),
            ("currency", existing.currency != currency),
            ("direction", existing.direction != direction),
        ]
        .into_iter()
        .filter_map(|(field, differs)| differs.then_some(field))
        .collect();
        if !differences.is_empty() {
            let exception_id = Uuid::new_v4().to_string();
            sqlx::query(
                "INSERT INTO reconciliation_exceptions
                     (organization_id, case_id, id, provider, provider_reference, reason, detail)
                 VALUES (?, ?, ?, ?, ?, 'conflicting-duplicate', ?)",
            )
            .bind(DEMO_ORGANIZATION)
            .bind(&case_id)
            .bind(&exception_id)
            .bind(provider)
            .bind(provider_reference)
            .bind(differences.join(", "))
            .execute(&mut *db)
            .await
            .map_err(db_error)?;
            crate::audit::record(
                &mut db,
                &case_id,
                actor.id(),
                "reconciliation.exception_opened",
                "reconciliation_exception",
                &exception_id,
                &differences.join(", "),
            )
            .await
            .map_err(IntoResponse::into_response)?;
            db.commit().await.map_err(db_error)?;
            return Err((
                StatusCode::CONFLICT,
                Json(serde_json::json!({ "exception_id": exception_id })),
            )
                .into_response());
        }
        (StatusCode::OK, existing)
    } else {
        let transaction = sqlx::query_as::<_, Transaction>(
            "INSERT INTO transactions (
                 organization_id, case_id, id, provider, provider_reference, amount_minor,
                 currency, direction, occurred_at, created_by
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             RETURNING id, provider, provider_reference, amount_minor, currency, direction,
                       occurred_at, created_by, created_at",
        )
        .bind(DEMO_ORGANIZATION)
        .bind(&case_id)
        .bind(Uuid::new_v4().to_string())
        .bind(provider)
        .bind(provider_reference)
        .bind(input.amount_minor)
        .bind(&currency)
        .bind(direction)
        .bind(occurred_at)
        .bind(actor.id())
        .fetch_one(&mut *db)
        .await
        .map_err(db_error)?;
        (StatusCode::CREATED, transaction)
    };

    let source = sqlx::query(
        "INSERT INTO transaction_sources (organization_id, case_id, transaction_id, observation_id)
         VALUES (?, ?, ?, ?)
         ON CONFLICT (organization_id, case_id, transaction_id, observation_id) DO NOTHING",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(&case_id)
    .bind(&transaction.id)
    .bind(observation_id)
    .execute(&mut *db)
    .await
    .map_err(db_error)?;
    if source.rows_affected() > 0 {
        crate::audit::record(
            &mut db,
            &case_id,
            actor.id(),
            if status == StatusCode::CREATED {
                "transaction.recorded"
            } else {
                "transaction.duplicate_source_added"
            },
            "transaction",
            &transaction.id,
            &format!("observation_id={observation_id}"),
        )
        .await
        .map_err(IntoResponse::into_response)?;
    }
    let sources = load_sources(&mut db, &case_id, Some(&transaction.id))
        .await
        .map_err(db_error)?;
    db.commit().await.map_err(db_error)?;

    Ok((
        status,
        Json(TransactionWithSources::new(transaction, sources)),
    ))
}

pub(crate) async fn list_transactions(
    actor: Actor,
    State(state): State<AppState>,
    Path(case_id): Path<String>,
) -> Result<Json<Ledger>, StatusCode> {
    let case_id = Uuid::parse_str(&case_id)
        .map_err(|_| StatusCode::NOT_FOUND)?
        .to_string();
    require_member(&state.pool, &case_id, &actor).await?;
    let mut db = state.pool.begin().await.map_err(database_error)?;
    let transactions = sqlx::query_as::<_, Transaction>(
        "SELECT id, provider, provider_reference, amount_minor, currency, direction,
                occurred_at, created_by, created_at
         FROM transactions WHERE organization_id = ? AND case_id = ?
         ORDER BY created_at, id",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(&case_id)
    .fetch_all(&mut *db)
    .await
    .map_err(database_error)?;
    let mut sources = HashMap::<_, Vec<_>>::new();
    for source in load_sources(&mut db, &case_id, None)
        .await
        .map_err(database_error)?
    {
        sources
            .entry(source.transaction_id.clone())
            .or_default()
            .push(source);
    }
    let open_exceptions = open_exceptions(&mut db, &case_id).await?;
    db.commit().await.map_err(database_error)?;

    Ok(Json(Ledger {
        transactions: transactions
            .into_iter()
            .map(|transaction| {
                let sources = sources.remove(&transaction.id).unwrap_or_default();
                TransactionWithSources::new(transaction, sources)
            })
            .collect(),
        open_exceptions,
    }))
}

pub(crate) async fn open_exceptions(
    db: &mut sqlx::SqliteConnection,
    case_id: &str,
) -> Result<Vec<ReconciliationException>, StatusCode> {
    sqlx::query_as::<_, ReconciliationException>(
        "SELECT id, provider, provider_reference, reason, status, detail, created_at
         FROM reconciliation_exceptions
         WHERE organization_id = ? AND case_id = ? AND status = 'open'
         ORDER BY created_at, id",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(case_id)
    .fetch_all(db)
    .await
    .map_err(database_error)
}

async fn load_sources(
    db: &mut SqliteConnection,
    case_id: &str,
    transaction_id: Option<&str>,
) -> Result<Vec<Source>, sqlx::Error> {
    sqlx::query_as(
        "SELECT s.transaction_id, s.observation_id, o.evidence_id, o.locator
         FROM transaction_sources s
         JOIN observations o ON o.organization_id = s.organization_id
           AND o.case_id = s.case_id AND o.id = s.observation_id
         WHERE s.organization_id = ?1 AND s.case_id = ?2
           AND (?3 IS NULL OR s.transaction_id = ?3)
         ORDER BY s.transaction_id, s.observation_id",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(case_id)
    .bind(transaction_id)
    .fetch_all(db)
    .await
}

pub(crate) async fn source_counts(
    db: &mut SqliteConnection,
    case_id: &str,
    exclusions: &Exclusions,
) -> Result<Vec<(String, i64, i64)>, StatusCode> {
    sqlx::query_as(
        "SELECT t.id, COUNT(o.id), COUNT(DISTINCT e.sha256)
         FROM transactions t
         LEFT JOIN transaction_sources s ON s.organization_id = t.organization_id
           AND s.case_id = t.case_id AND s.transaction_id = t.id
         LEFT JOIN observations o ON o.organization_id = s.organization_id
           AND o.case_id = s.case_id AND o.id = s.observation_id
           AND o.evidence_id NOT IN (SELECT value FROM json_each(?3))
           AND o.id NOT IN (SELECT value FROM json_each(?4))
         LEFT JOIN evidence e ON e.organization_id = o.organization_id
           AND e.case_id = o.case_id AND e.id = o.evidence_id
         WHERE t.organization_id = ?1 AND t.case_id = ?2
         GROUP BY t.id ORDER BY t.id",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(case_id)
    .bind(exclusions.evidence_json())
    .bind(exclusions.observations_json())
    .fetch_all(db)
    .await
    .map_err(database_error)
}
