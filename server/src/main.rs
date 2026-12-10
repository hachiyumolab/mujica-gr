mod analysis;
mod analyzer;
mod api;
mod backup;
mod backup_crypto;
mod compress;
mod config;
mod covers;
mod database;
mod error;
mod game_sync;
mod history;
mod imports;
mod listening_sync;
mod metadata;
mod models;
mod music;
mod playlists;
mod pwa;
mod transcode;
mod uploads;
mod watch;

use std::net::SocketAddr;
use std::sync::Arc;

use api::AppState;
use config::Config;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let config = Config::from_env();
    database::initialize(&config.database_path)?;
    transcode::trim_at_start(&config.database_path);

    // 曲は、サーバー機の音楽フォルダを直接読み書きする（Qi Drive には、もう頼らない）
    if std::env::var_os("QI_DRIVE_URL").is_some() {
        eprintln!("QI_DRIVE_URL は使われなくなりました。音楽が入っているフォルダを MUJICA_MUSIC_DIR に指定してください");
    }
    let music = music::MusicDir::open(&config.music_dir)
        .map_err(|message| format!("{message}。音楽が入っているフォルダを MUJICA_MUSIC_DIR に指定してください"))?;
    let music = music.with_upload_dir(&config.upload_dir)?;
    eprintln!("音楽フォルダ: {}", music.root().display());

    let state = AppState {
        database_path: Arc::new(config.database_path),
        music: Arc::new(music),
    };

    if config.analyze_in_background {
        analysis::spawn_worker(state.clone());
    }
    if config.watch_files {
        watch::spawn_worker(state.clone());
    }
    if config.daily_backup {
        backup::spawn_worker(state.clone(), config.backup_keep);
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
