mod api;
mod config;
mod database;
mod error;
mod history;
mod imports;
mod metadata;
mod models;
mod playlists;
mod transcode;
mod uploads;

use std::net::SocketAddr;
use std::sync::Arc;

use api::AppState;
use config::Config;
use reqwest::Client;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let config = Config::from_env();
    database::initialize(&config.database_path)?;

    let state = AppState {
        database_path: Arc::new(config.database_path),
        qi_drive_url: Arc::from(config.qi_drive_url),
        http: Client::builder().build()?,
    };

    let address: SocketAddr = config.bind_address.parse()?;
    let listener = tokio::net::TcpListener::bind(address).await?;
    eprintln!("Mujica API listening on {address}");
    axum::serve(listener, api::router(state)).await?;
    Ok(())
}
