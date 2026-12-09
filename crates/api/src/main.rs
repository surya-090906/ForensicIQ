use std::{env, error::Error};

use forensiciq_api::{AppState, DemoCredentials, app, migrate};
use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};

#[tokio::main]
async fn main() -> Result<(), Box<dyn Error>> {
    let credentials = DemoCredentials::new(
        env::var("FORENSICIQ_INVESTIGATOR_TOKEN")?,
        env::var("FORENSICIQ_REVIEWER_TOKEN")?,
    )?;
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
    let listener = tokio::net::TcpListener::bind("127.0.0.1:3000").await?;
    println!("ForensicIQ synthetic demo listening on http://127.0.0.1:3000");
    axum::serve(listener, app(AppState::new(pool, credentials))).await?;
    Ok(())
}
