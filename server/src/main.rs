mod analysis;
mod analyzer;
mod api;
mod compress;
mod config;
mod covers;
mod database;
mod error;
mod history;
mod imports;
mod listening_sync;
mod metadata;
mod models;
mod playlists;
mod pwa;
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

    if config.analyze_in_background {
        analysis::spawn_worker(state.clone());
    }

    let address: SocketAddr = config.bind_address.parse()?;
    let listener = tokio::net::TcpListener::bind(address).await?;
    eprintln!("Mujica API listening on {address}");
    let app = api::router(state);
    let app = match config.pwa_dir {
        Some(dir) => {
            eprintln!("PWA を配信します: {}", dir.display());
            pwa::serve(app, dir)
        }
        None => app,
    };
    axum::serve(listener, compress::layer(app)).await?;
    Ok(())
}
