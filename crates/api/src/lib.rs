use std::{io, sync::Arc};

use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, FromRequestParts, Path, Request, State},
    http::{HeaderValue, StatusCode, header, request::Parts},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use serde::{Deserialize, Serialize};
use sqlx::{SqliteConnection, SqlitePool};
use subtle::ConstantTimeEq;
use uuid::Uuid;

mod ask;
mod audit;
mod authenticity;
mod claims;
mod complaints;
mod corrections;
mod evidence;
mod findings;
mod gaps;
mod graph;
mod handover;
mod independence;
mod manifest;
mod matches;
pub mod model;
mod recovery;
mod requests;
mod tasks;
pub mod timeline;
mod timeline_view;
mod transactions;
mod what_if;

pub use evidence::{EvidenceStore, FsEvidenceStore, HashFuture, StoreFuture};

const DEMO_ORGANIZATION: &str = "forensiciq-demo";
const MAX_EVIDENCE_BYTES: usize = 2 * 1024 * 1024;

pub struct DemoCredentials {
    investigator: String,
    reviewer: String,
    victim: Option<String>,
}

fn valid_token(token: &str) -> bool {
    token.len() == 64 && token.bytes().all(|byte| byte.is_ascii_hexdigit())
}

impl DemoCredentials {
    pub fn new(investigator: String, reviewer: String) -> io::Result<Self> {
        if !valid_token(&investigator) || !valid_token(&reviewer) || investigator == reviewer {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "configure two distinct 64-character hexadecimal demo tokens",
            ));
        }
        Ok(Self {
            investigator,
            reviewer,
            victim: None,
        })
    }

    pub fn with_victim(mut self, token: String) -> io::Result<Self> {
        if !valid_token(&token) || token == self.investigator || token == self.reviewer {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "configure a distinct 64-character hexadecimal victim token",
            ));
        }
        self.victim = Some(token);
        Ok(self)
    }
}

#[derive(Clone)]
pub struct AppState {
    pool: SqlitePool,
    credentials: Arc<DemoCredentials>,
    demo_mode: bool,
    store: Arc<dyn EvidenceStore>,
    model: Option<Arc<dyn model::ModelProvider>>,
}

impl AppState {
    pub fn new(pool: SqlitePool, credentials: DemoCredentials) -> Self {
        Self::new_with_store(
            pool,
            credentials,
            Arc::new(FsEvidenceStore::new("data/evidence")),
        )
    }

    pub fn new_with_store(
        pool: SqlitePool,
        credentials: DemoCredentials,
        store: Arc<dyn EvidenceStore>,
    ) -> Self {
        Self {
            pool,
            credentials: Arc::new(credentials),
            demo_mode: false,
            store,
            model: None,
        }
    }

    pub fn with_demo_mode(mut self, enabled: bool) -> Self {
        self.demo_mode = enabled;
        self
    }

    pub fn with_model_provider(mut self, provider: Arc<dyn model::ModelProvider>) -> Self {
        self.model = Some(provider);
        self
    }
}

enum Actor {
    Investigator,
    Reviewer,
    Victim,
}

impl Actor {
    fn id(&self) -> &'static str {
        match self {
            Self::Investigator => "demo-investigator",
            Self::Reviewer => "demo-reviewer",
            Self::Victim => "demo-victim",
        }
    }
}

impl FromRequestParts<AppState> for Actor {
    type Rejection = Response;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let unauthorized = || {
            (
                StatusCode::UNAUTHORIZED,
                [(header::WWW_AUTHENTICATE, "Bearer")],
            )
                .into_response()
        };
        let token = parts
            .headers
            .get(header::AUTHORIZATION)
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.split_once(' '))
            .filter(|(scheme, _)| scheme.eq_ignore_ascii_case("Bearer"))
            .map(|(_, token)| token.as_bytes())
            .ok_or_else(unauthorized)?;

        if bool::from(token.ct_eq(state.credentials.investigator.as_bytes())) {
            return Ok(Self::Investigator);
        }
        if bool::from(token.ct_eq(state.credentials.reviewer.as_bytes())) {
            return Ok(Self::Reviewer);
        }
        if state
            .credentials
            .victim
            .as_ref()
            .is_some_and(|victim| bool::from(token.ct_eq(victim.as_bytes())))
        {
            return Ok(Self::Victim);
        }
        Err(unauthorized())
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CreateCase {
    title: String,
    purpose: String,
}

#[derive(Serialize, sqlx::FromRow)]
struct Case {
    id: String,
    title: String,
    purpose: String,
    created_at: String,
}

pub async fn migrate(pool: &SqlitePool) -> Result<(), sqlx::migrate::MigrateError> {
    sqlx::migrate!().run(pool).await
}

pub fn app(state: AppState) -> Router {
    let router = Router::new();
    let router = if state.demo_mode {
        router.route("/api/v1/demo/session", get(demo_session))
    } else {
        router
    };
    router
        .route(
            "/api/v1/cases",
            get(list_cases)
                .post(create_case)
                .layer(DefaultBodyLimit::max(16 * 1024)),
        )
        .route("/api/v1/cases/{id}", get(get_case))
        .route("/api/v1/cases/{id}/audit", get(audit::list))
        .route("/api/v1/cases/{id}/audit/verify", get(audit::verify))
        .route(
            "/api/v1/cases/{id}/requests",
            get(requests::list)
                .post(requests::create)
                .layer(DefaultBodyLimit::max(32 * 1024)),
        )
        .route("/api/v1/cases/{id}/requests/{rid}", get(requests::get))
        .route(
            "/api/v1/cases/{id}/requests/{rid}/{action}",
            post(requests::transition).layer(DefaultBodyLimit::max(32 * 1024)),
        )
        .route(
            "/api/v1/cases/{id}/tasks",
            get(tasks::list)
                .post(tasks::create)
                .layer(DefaultBodyLimit::max(32 * 1024)),
        )
        .route(
            "/api/v1/cases/{id}/tasks/{task_id}/complete",
            post(tasks::complete),
        )
        .route(
            "/api/v1/cases/{id}/tasks/{task_id}/cancel",
            post(tasks::cancel),
        )
        .route("/api/v1/cases/{id}/handover", get(handover::get))
        .route("/api/v1/cases/{id}/manifest", get(manifest::get))
        .route(
            "/api/v1/cases/{id}/evidence/{evidence_id}/certificate-draft",
            post(manifest::draft),
        )
        .route(
            "/api/v1/cases/{id}/evidence",
            get(evidence::list_evidence)
                .post(evidence::ingest_evidence)
                .layer(DefaultBodyLimit::max(MAX_EVIDENCE_BYTES)),
        )
        .route(
            "/api/v1/cases/{id}/evidence/{evidence_id}",
            get(evidence::get_evidence),
        )
        .route(
            "/api/v1/cases/{id}/identifiers",
            get(evidence::identifiers::list_identifiers),
        )
        .route("/api/v1/cases/{id}/search", get(evidence::search::search))
        .route("/api/v1/cases/{id}/graph", get(graph::get_graph))
        .route(
            "/api/v1/cases/{id}/timeline",
            get(timeline_view::get_timeline),
        )
        .route("/api/v1/cases/{id}/findings", get(findings::get_findings))
        .route("/api/v1/cases/{id}/matches", get(matches::get_matches))
        .route("/api/v1/cases/{id}/gaps", get(gaps::get_gaps))
        .route(
            "/api/v1/cases/{id}/authenticity",
            get(authenticity::get_authenticity),
        )
        .route("/api/v1/cases/{id}/what-if", post(what_if::post_what_if))
        .route(
            "/api/v1/cases/{id}/independence",
            get(independence::get_independence),
        )
        .route(
            "/api/v1/cases/{id}/ask",
            post(ask::ask).layer(DefaultBodyLimit::max(8 * 1024)),
        )
        .route(
            "/api/v1/cases/{id}/transactions",
            get(transactions::list_transactions)
                .post(transactions::create_transaction)
                .layer(DefaultBodyLimit::max(8 * 1024)),
        )
        .route(
            "/api/v1/cases/{id}/transactions/{transaction_id}/recovery",
            post(recovery::create_event).layer(DefaultBodyLimit::max(8 * 1024)),
        )
        .route("/api/v1/cases/{id}/recovery", get(recovery::get_recovery))
        .route(
            "/api/v1/cases/{id}/claims",
            get(claims::list_claims)
                .post(claims::create_claim)
                .layer(DefaultBodyLimit::max(32 * 1024)),
        )
        .route(
            "/api/v1/cases/{id}/claims/{claim_id}/review",
            post(claims::review_claim).layer(DefaultBodyLimit::max(32 * 1024)),
        )
        .route(
            "/api/v1/cases/{id}/claims/{claim_id}/revalidate",
            post(claims::revalidate_claim).layer(DefaultBodyLimit::max(32 * 1024)),
        )
        .route(
            "/api/v1/cases/{id}/observations/{observation_id}/corrections",
            post(corrections::correct_observation).layer(DefaultBodyLimit::max(128 * 1024)),
        )
        .route(
            "/api/v1/victim/complaints",
            get(complaints::list_own)
                .post(complaints::create)
                .layer(DefaultBodyLimit::max(32 * 1024)),
        )
        .route("/api/v1/victim/complaints/{id}", get(complaints::get))
        .route(
            "/api/v1/victim/complaints/{id}/submit",
            post(complaints::submit).layer(DefaultBodyLimit::max(8 * 1024)),
        )
        .route("/api/v1/complaints", get(complaints::list_staff))
        .route(
            "/api/v1/complaints/{id}/open-case",
            post(complaints::open_case),
        )
        .route(
            "/api/v1/cases/{id}/updates",
            post(complaints::create_update).layer(DefaultBodyLimit::max(8 * 1024)),
        )
        .route(
            "/api/v1/cases/{id}/updates/{uid}/approve",
            post(complaints::approve_update),
        )
        .route_layer(middleware::from_fn(no_store))
        .route("/health/live", get(|| async { StatusCode::NO_CONTENT }))
        .with_state(state)
}

async fn demo_session(State(state): State<AppState>) -> Json<serde_json::Value> {
    Json(serde_json::json!({
        "investigator_token": state.credentials.investigator,
        "reviewer_token": state.credentials.reviewer,
        "victim_token": state.credentials.victim,
    }))
}

async fn no_store(request: Request, next: Next) -> Response {
    let mut response = next.run(request).await;
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

async fn list_cases(
    actor: Actor,
    State(state): State<AppState>,
) -> Result<Json<Vec<Case>>, StatusCode> {
    if matches!(actor, Actor::Victim) {
        return Err(StatusCode::FORBIDDEN);
    }
    let cases = sqlx::query_as::<_, Case>(
        "SELECT c.id, c.title, c.purpose, c.created_at
         FROM cases c
         JOIN case_members m ON m.organization_id = c.organization_id AND m.case_id = c.id
         WHERE c.organization_id = ? AND m.actor_id = ?
         ORDER BY c.created_at DESC, c.id DESC",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(actor.id())
    .fetch_all(&state.pool)
    .await
    .map_err(database_error)?;
    Ok(Json(cases))
}

async fn create_case(
    actor: Actor,
    State(state): State<AppState>,
    Json(input): Json<CreateCase>,
) -> Result<(StatusCode, Json<Case>), StatusCode> {
    if !matches!(actor, Actor::Investigator) {
        return Err(StatusCode::FORBIDDEN);
    }
    let title = input.title.trim();
    let purpose = input.purpose.trim();
    if title.is_empty()
        || title.chars().count() > 120
        || purpose.is_empty()
        || purpose.chars().count() > 1000
    {
        return Err(StatusCode::UNPROCESSABLE_ENTITY);
    }

    let mut transaction = state.pool.begin().await.map_err(database_error)?;
    let case = insert_case(&mut transaction, &actor, title, purpose).await?;
    if state.demo_mode {
        insert_case_member(&mut transaction, &case.id, &Actor::Reviewer).await?;
    }
    transaction.commit().await.map_err(database_error)?;
    Ok((StatusCode::CREATED, Json(case)))
}

async fn insert_case(
    db: &mut SqliteConnection,
    actor: &Actor,
    title: &str,
    purpose: &str,
) -> Result<Case, StatusCode> {
    let id = Uuid::new_v4().to_string();
    let case = sqlx::query_as::<_, Case>(
        "INSERT INTO cases (organization_id, id, title, purpose) VALUES (?, ?, ?, ?)
         RETURNING id, title, purpose, created_at",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(&id)
    .bind(title)
    .bind(purpose)
    .fetch_one(&mut *db)
    .await
    .map_err(database_error)?;
    insert_case_member(db, &id, actor).await?;
    crate::audit::record(db, &id, actor.id(), "case.created", "case", &id, "").await?;
    Ok(case)
}

async fn insert_case_member(
    db: &mut SqliteConnection,
    case_id: &str,
    actor: &Actor,
) -> Result<(), StatusCode> {
    sqlx::query("INSERT INTO case_members (organization_id, case_id, actor_id) VALUES (?, ?, ?)")
        .bind(DEMO_ORGANIZATION)
        .bind(case_id)
        .bind(actor.id())
        .execute(db)
        .await
        .map_err(database_error)?;
    Ok(())
}

async fn get_case(
    actor: Actor,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<Case>, StatusCode> {
    if matches!(actor, Actor::Victim) {
        return Err(StatusCode::NOT_FOUND);
    }
    let id = Uuid::parse_str(&id).map_err(|_| StatusCode::NOT_FOUND)?;
    sqlx::query_as::<_, Case>(
        "SELECT c.id, c.title, c.purpose, c.created_at
         FROM cases c
         JOIN case_members m ON m.organization_id = c.organization_id AND m.case_id = c.id
         WHERE c.organization_id = ? AND c.id = ? AND m.actor_id = ?",
    )
    .bind(DEMO_ORGANIZATION)
    .bind(id.to_string())
    .bind(actor.id())
    .fetch_optional(&state.pool)
    .await
    .map_err(database_error)?
    .map(Json)
    .ok_or(StatusCode::NOT_FOUND)
}

fn database_error(_: sqlx::Error) -> StatusCode {
    StatusCode::INTERNAL_SERVER_ERROR
}
