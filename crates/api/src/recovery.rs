use std::collections::BTreeMap;

use axum::{
    Json,
    extract::{Path, State, rejection::JsonRejection},
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde::{Deserialize, Serialize};
use sqlx::SqliteConnection;
use uuid::Uuid;

use crate::{Actor, AppState, DEMO_ORGANIZATION, database_error, evidence::require_member};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct CreateEvent {
    kind: String,
    amount_minor: i64,
    reference_note: Option<String>,
    reverses_event_id: Option<String>,
}

#[derive(Serialize, sqlx::FromRow)]
pub(crate) struct RecoveryEvent {
    id: String,
    transaction_id: String,
    kind: String,
    amount_minor: i64,
    currency: String,
    reference_note: Option<String>,
    reverses_event_id: Option<String>,
    created_by: String,
    created_at: String,
}

#[derive(Default, sqlx::FromRow)]
struct Allocation {
    loss_minor: i64,
    refunded_minor: i64,
    held_minor: i64,
}

#[derive(Serialize)]
pub(crate) struct Totals {
    loss_minor: i64,
    refunded_minor: i64,
    held_minor: i64,
    outstanding_minor: i64,
    unaccounted_minor: i64,
}

impl From<Allocation> for Totals {
    fn from(allocation: Allocation) -> Self {
        let outstanding_minor = allocation.loss_minor - allocation.refunded_minor;
        Self {
            loss_minor: allocation.loss_minor,
            refunded_minor: allocation.refunded_minor,
            held_minor: allocation.held_minor,
            outstanding_minor,
            unaccounted_minor: outstanding_minor - allocation.held_minor,
        }
    }
}

#[derive(sqlx::FromRow)]
struct TransactionAllocation {
    transaction_id: String,
    currency: String,
    #[sqlx(flatten)]
    allocation: Allocation,
}

#[derive(Serialize)]
struct TransactionRecovery {
    transaction_id: String,
    currency: String,
    #[serde(flatten)]
    totals: Totals,
}

#[derive(Serialize)]
pub(crate) struct RecoverySummary {
    transactions: Vec<TransactionRecovery>,
    pub(crate) totals_by_currency: BTreeMap<String, Totals>,
}

const ALLOCATIONS: &str = "
    SELECT t.id AS transaction_id, t.currency,
           CASE WHEN t.direction = 'debit' THEN t.amount_minor ELSE 0 END AS loss_minor,
           COALESCE(SUM(CASE WHEN e.kind = 'refund' THEN e.amount_minor END), 0) AS refunded_minor,
           COALESCE(SUM(CASE e.kind WHEN 'hold' THEN e.amount_minor
                                  WHEN 'release' THEN -e.amount_minor END), 0) AS held_minor
    FROM transactions t
    LEFT JOIN recovery_events e ON e.organization_id = t.organization_id
         AND e.case_id = t.case_id AND e.transaction_id = t.id AND e.kind <> 'reversal'
         AND NOT EXISTS (
             SELECT 1 FROM recovery_events r WHERE r.organization_id = e.organization_id
               AND r.case_id = e.case_id AND r.transaction_id = e.transaction_id
               AND r.reverses_event_id = e.id
         )
    WHERE t.organization_id = ?1 AND t.case_id = ?2 AND (?3 IS NULL OR t.id = ?3)
    GROUP BY t.organization_id, t.case_id, t.id
    ORDER BY t.created_at, t.id";

fn invalid(rule: &str) -> Response {
    (
        StatusCode::UNPROCESSABLE_ENTITY,
        Json(serde_json::json!({ "error": rule })),
    )
        .into_response()
}

pub(crate) async fn create_event(
    actor: Actor,
    State(state): State<AppState>,
    Path((case_id, transaction_id)): Path<(String, String)>,
    input: Result<Json<CreateEvent>, JsonRejection>,
) -> Result<(StatusCode, Json<RecoveryEvent>), Response> {
    let not_found = || StatusCode::NOT_FOUND.into_response();
    let case_id = Uuid::parse_str(&case_id)
        .map_err(|_| not_found())?
        .to_string();
    require_member(&state.pool, &case_id, &actor)
        .await
        .map_err(IntoResponse::into_response)?;
    if !matches!(actor, Actor::Investigator) {
        return Err(StatusCode::FORBIDDEN.into_response());
    }
    let transaction_id = Uuid::parse_str(&transaction_id)
        .map_err(|_| not_found())?
        .to_string();

    let db_error = |error| database_error(error).into_response();
    let mut db = state
        .pool
        .begin_with("BEGIN IMMEDIATE")
        .await
        .map_err(db_error)?;
    let TransactionAllocation {
        currency,
        allocation,
        ..
    } = sqlx::query_as(ALLOCATIONS)
        .bind(DEMO_ORGANIZATION)
        .bind(&case_id)
        .bind(&transaction_id)
        .fetch_optional(&mut *db)
        .await
        .map_err(db_error)?
        .ok_or_else(not_found)?;
    if allocation.loss_minor == 0 {
        return Err(invalid("only debit transactions have recoverable loss"));
    }

    let Json(input) = input.map_err(IntoResponse::into_response)?;
    let amount = input.amount_minor;
    if amount <= 0 {
        return Err(invalid("amount_minor must be positive"));
    }
    let (kind, delta) = match (input.kind.as_str(), input.reverses_event_id.as_deref()) {
        (kind @ ("refund" | "hold" | "release"), None) => (kind.to_owned(), amount),
        ("reversal", Some(event_id)) => {
            let (kind, original_amount): (String, i64) = sqlx::query_as(
                "SELECT e.kind, e.amount_minor FROM recovery_events e
                 WHERE e.organization_id = ?1 AND e.case_id = ?2 AND e.transaction_id = ?3
                   AND e.id = ?4 AND e.kind <> 'reversal' AND NOT EXISTS (
                       SELECT 1 FROM recovery_events r
                       WHERE r.organization_id = ?1 AND r.case_id = ?2 AND r.transaction_id = ?3
                         AND r.reverses_event_id = e.id
                   )",
            )
            .bind(DEMO_ORGANIZATION)
            .bind(&case_id)
            .bind(&transaction_id)
            .bind(event_id)
            .fetch_optional(&mut *db)
            .await
            .map_err(db_error)?
            .ok_or_else(|| invalid("reversal must reference an unreversed refund, hold, or release on this transaction"))?;
            if amount != original_amount {
                return Err(invalid("reversal amount must match the original event"));
            }
            (kind, -amount)
        }
        _ => {
            return Err(invalid(
                "kind must be refund, hold, release, or reversal; only a reversal requires reverses_event_id",
            ));
        }
    };
    let loss = i128::from(allocation.loss_minor);
    let mut refunded = i128::from(allocation.refunded_minor);
    let mut held = i128::from(allocation.held_minor);
    let delta = i128::from(delta);
    match kind.as_str() {
        "refund" => refunded += delta,
        "hold" => held += delta,
        "release" => held -= delta,
        _ => return Err(StatusCode::INTERNAL_SERVER_ERROR.into_response()),
    }
    if !(0..=loss).contains(&refunded) {
        return Err(invalid("refunded amount must be between zero and loss"));
    }
    if held < 0 {
        return Err(invalid(
            "release or reversal cannot reduce held amount below zero",
        ));
    }
    if refunded + held > loss {
        return Err(invalid(
            "refunded amount plus held amount cannot exceed loss",
        ));
    }

    let event = sqlx::query_as::<_, RecoveryEvent>(
        "INSERT INTO recovery_events (
             organization_id, case_id, id, transaction_id, kind, amount_minor, currency,
             reference_note, reverses_event_id, created_by
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         RETURNING id, transaction_id, kind, amount_minor, currency, reference_note,
                   reverses_event_id, created_by, created_at",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(&case_id)
    .bind(Uuid::new_v4().to_string())
    .bind(&transaction_id)
    .bind(&input.kind)
    .bind(amount)
    .bind(currency)
    .bind(input.reference_note)
    .bind(input.reverses_event_id)
    .bind(actor.id())
    .fetch_one(&mut *db)
    .await
    .map_err(db_error)?;
    crate::audit::record(
        &mut db,
        &case_id,
        actor.id(),
        "recovery.event_recorded",
        "recovery_event",
        &event.id,
        &format!(
            "kind={} amount_minor={} currency={}",
            event.kind, event.amount_minor, event.currency
        ),
    )
    .await
    .map_err(IntoResponse::into_response)?;
    db.commit().await.map_err(db_error)?;
    Ok((StatusCode::CREATED, Json(event)))
}

pub(crate) async fn get_recovery(
    actor: Actor,
    State(state): State<AppState>,
    Path(case_id): Path<String>,
) -> Result<Json<RecoverySummary>, StatusCode> {
    let case_id = Uuid::parse_str(&case_id)
        .map_err(|_| StatusCode::NOT_FOUND)?
        .to_string();
    require_member(&state.pool, &case_id, &actor).await?;
    let mut db = state.pool.acquire().await.map_err(database_error)?;
    summarize(&mut db, &case_id).await.map(Json)
}

pub(crate) async fn summarize(
    db: &mut SqliteConnection,
    case_id: &str,
) -> Result<RecoverySummary, StatusCode> {
    let rows = sqlx::query_as::<_, TransactionAllocation>(ALLOCATIONS)
        .bind(DEMO_ORGANIZATION)
        .bind(case_id)
        .bind(None::<&str>)
        .fetch_all(db)
        .await
        .map_err(database_error)?;
    let mut totals_by_currency = BTreeMap::<_, Allocation>::new();
    let mut transactions = Vec::with_capacity(rows.len());
    for row in rows {
        let total = totals_by_currency.entry(row.currency.clone()).or_default();
        total.loss_minor = total
            .loss_minor
            .checked_add(row.allocation.loss_minor)
            .ok_or(StatusCode::INTERNAL_SERVER_ERROR)?;
        total.refunded_minor += row.allocation.refunded_minor;
        total.held_minor += row.allocation.held_minor;
        transactions.push(TransactionRecovery {
            transaction_id: row.transaction_id,
            currency: row.currency,
            totals: row.allocation.into(),
        });
    }
    Ok(RecoverySummary {
        transactions,
        totals_by_currency: totals_by_currency
            .into_iter()
            .map(|(currency, allocation)| (currency, allocation.into()))
            .collect(),
    })
}
