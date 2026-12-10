use std::{env, error::Error, path::PathBuf, sync::Arc, time::Duration};

use forensiciq_api::model::OpenAiCompatible;
use forensiciq_api::{AppState, DemoCredentials, FsEvidenceStore, app, migrate};
use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};

#[tokio::main]
async fn main() -> Result<(), Box<dyn Error>> {
    let model = OpenAiCompatible::from_env()?;
    let credentials = DemoCredentials::new(env::var("FORENSICIQ_INVESTIGATOR_TOKEN")?)?;
    tokio::fs::create_dir_all("data").await?;
    let pool = SqlitePoolOptions::new()
        .connect_with(
            SqliteConnectOptions::new()
                .filename("data/forensiciq.sqlite")
                .create_if_missing(true)
                .foreign_keys(true),
        )
        .await?;
    migrate(&pool).await?;
    let evidence_dir =
        env::var("FORENSICIQ_EVIDENCE_DIR").unwrap_or_else(|_| "data/evidence".to_owned());
    let store = Arc::new(FsEvidenceStore::new(evidence_dir));
    let demo_mode = env::var("FORENSICIQ_DEMO_MODE").as_deref() == Ok("1");
    let mut state = AppState::new_with_store(pool, credentials, store).with_demo_mode(demo_mode);
    if let Some((name, provider)) = model {
        println!("Model provider {name} ({})", provider.model());
        state = state.with_model_provider(Arc::new(provider));
    }
    let listener = tokio::net::TcpListener::bind("127.0.0.1:3000").await?;
    let dirs = env::var("FORENSICIQ_IMPORT_DIRS").unwrap_or_default();
    let dirs = dirs
        .split(';')
        .map(str::trim)
        .filter(|dir| !dir.is_empty())
        .map(PathBuf::from)
        .collect();
    let interval = env::var("FORENSICIQ_IMPORT_INTERVAL_SECS")
        .ok()
        .and_then(|value| value.trim().parse::<u64>().ok())
        .filter(|seconds| *seconds > 0)
        .unwrap_or(10);
    state = state.with_auto_import(dirs, Duration::from_secs(interval));
    println!("ForensicIQ synthetic demo listening on http://127.0.0.1:3000");
    axum::serve(listener, app(state)).await?;
    Ok(())
}
