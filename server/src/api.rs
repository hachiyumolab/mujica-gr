use std::path::{Component, Path, PathBuf};
use std::sync::Arc;

use axum::body::Body;
use axum::extract::{Path as AxumPath, Query, State};
use axum::http::{header, HeaderMap, HeaderValue, Method, StatusCode};
use axum::response::Response;
use axum::routing::{get, post, put};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use sha2::Digest;
use tokio::io::{AsyncReadExt, AsyncSeekExt};

use crate::database;
use crate::error::ApiError;
use crate::metadata;
use crate::music::{MusicDir, SourceError};
use crate::transcode::{self, Quality, TranscodeError};
use crate::models::{
    BatchImportError, BatchImportItem, BatchImportRequest, BatchImportResponse, Health,
    ImportTrackRequest, SyncManifest, Track, TrackList,
};

#[derive(Clone)]
pub struct AppState {
    pub database_path: Arc<PathBuf>,
    /// 音楽フォルダ（曲の置き場所。サーバー機のフォルダ）
    pub music: Arc<MusicDir>,
}

pub fn router(state: AppState) -> Router {
    Router::new()
        .route("/api/v1/health", get(health))
        .route("/api/v1/source/files", get(source_files))
        .route(
            "/api/v1/library/tracks",
            get(list_tracks).post(import_track),
        )
        .route(
            "/api/v1/library/tracks/import-batch",
            post(import_tracks_batch),
        )
        .route(
            "/api/v1/library/tracks/{id}",
            get(get_track).delete(remove_track),
        )
        .route("/api/v1/library/tracks/{id}/audio", get(stream_track))
        .route("/api/v1/library/tracks/{id}/cover", get(crate::covers::track_cover))
        .route("/api/v1/library/upload", put(crate::uploads::upload_track))
        .route("/api/v1/library/tracks/by-hash", get(tracks_by_hash))
        .route("/api/v1/library/maintenance/hashes", post(backfill_hashes))
        .route("/api/v1/sync/manifest", get(sync_manifest))
        .route("/api/v1/library/tracks/{id}/rescan", post(rescan_track))
        .route("/api/v1/library/tracks/{id}/relink", post(relink_track))
        .route(
            "/api/v1/library/tracks/{id}/relink-candidates",
            get(relink_candidates),
        )
        .merge(crate::playlists::router())
        .merge(crate::history::router())
        .merge(crate::imports::router())
        .merge(crate::listening_sync::router())
        .merge(crate::game_sync::router())
        .merge(crate::backup::router())
        .merge(crate::analysis::router())
        .layer(axum::middleware::from_fn(allow_app_origin))
        .with_state(state)
}

/// 音・ジャケットを Web Audio で読んでよい画面（Mujic@ の窓）。
/// macOS は tauri://localhost、Windows は http(s)://tauri.localhost、開発中は Vite の http://localhost:1420
const APP_ORIGINS: &[&str] = &[
    "tauri://localhost",
    "http://tauri.localhost",
    "https://tauri.localhost",
    "http://localhost:1420",
];

/// アプリの画面にだけ、読み出した中身を使ってよいと知らせる（CORS）。
/// Desktop の DJ の技は、曲の音を Web Audio に通して加工する。この知らせが無いと、ブラウザーの決まりで音が無音にされる。
/// ほかの Web サイト（Origin が違うもの）には知らせないので、これまでどおり中身は読めない。
async fn allow_app_origin(
    request: axum::extract::Request,
    next: axum::middleware::Next,
) -> Response {
    let reading = matches!(*request.method(), Method::GET | Method::HEAD);
    let origin = request
        .headers()
        .get(header::ORIGIN)
        .and_then(|value| value.to_str().ok())
        .filter(|origin| reading && APP_ORIGINS.contains(origin))
        .and_then(|origin| HeaderValue::from_str(origin).ok());
    let mut response = next.run(request).await;
    let headers = response.headers_mut();
    // 画面ごとに答えが変わるので、途中の置き場所（キャッシュ）が取り違えないようにする
    headers.append(header::VARY, HeaderValue::from_static("Origin"));
    if let Some(origin) = origin {
        headers.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin);
        headers.insert(
            header::ACCESS_CONTROL_EXPOSE_HEADERS,
            HeaderValue::from_static("Content-Range, Content-Length, Accept-Ranges"),
        );
    }
    response
}

async fn health() -> Json<Health> {
    Json(Health {
        service: "mujica-server",
        version: env!("CARGO_PKG_VERSION"),
    })
}

#[derive(Deserialize)]
struct SourceFilesQuery {
    #[serde(default)]
    path: String,
}

// 音楽フォルダの中のフォルダの一覧（`GET /api/v1/source/files?path=`）。`/` だけの指定は、音楽フォルダの直下
async fn source_files(
    State(state): State<AppState>,
    Query(query): Query<SourceFilesQuery>,
) -> Result<Json<crate::music::Listing>, ApiError> {
    let music = state.music.clone();
    let listing = tokio::task::spawn_blocking(move || music.list(&query.path))
        .await
        .map_err(|e| ApiError::internal(format!("フォルダ一覧の取得が中断されました: {e}")))??;
    Ok(Json(listing))
}

async fn list_tracks(
    State(state): State<AppState>,
    Query(query): Query<TrackListQuery>,
) -> Result<Json<TrackList>, ApiError> {
    let search = query
        .q
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty());
    if search
        .as_ref()
        .is_some_and(|value| value.chars().count() > 200)
    {
        return Err(ApiError::bad_request(
            "query_too_long",
            "検索語は 200 文字以内で指定してください",
        ));
    }
    let limit = query.limit.unwrap_or(100).clamp(1, 500);
    let offset = query.offset.unwrap_or(0);
    if offset > 1_000_000 {
        return Err(ApiError::bad_request(
            "offset_too_large",
            "offset は 1,000,000 以下で指定してください",
        ));
    }
    let path = state.database_path.clone();
    let query_text = search.clone();
    let (items, total) = tokio::task::spawn_blocking(move || {
        database::list(&path, query_text.as_deref(), limit, offset)
    })
    .await
    .map_err(|e| ApiError::internal(format!("曲一覧の処理が中断されました: {e}")))??;
    Ok(Json(TrackList {
        items,
        total,
        limit,
        offset,
    }))
}

#[derive(Debug, Deserialize)]
struct TrackListQuery {
    q: Option<String>,
    limit: Option<u32>,
    offset: Option<u64>,
}

async fn import_track(
    State(state): State<AppState>,
    Json(request): Json<ImportTrackRequest>,
) -> Result<(StatusCode, Json<Track>), ApiError> {
    let source_path = normalize_source_path(&request.path)?;
    let track = import_source_path(state, source_path, None).await?;
    Ok((StatusCode::OK, Json(track)))
}

async fn import_tracks_batch(
    State(state): State<AppState>,
    Json(request): Json<BatchImportRequest>,
) -> Result<Json<BatchImportResponse>, ApiError> {
    if request.paths.is_empty() {
        return Err(ApiError::bad_request(
            "empty_import_batch",
            "1〜100 個のパスを指定してください",
        ));
    }
    if request.paths.len() > 100 {
        return Err(ApiError::bad_request(
            "import_batch_too_large",
            "1 回の取り込みは 100 曲までです",
        ));
    }

    let mut items = Vec::with_capacity(request.paths.len());
    let mut imported = 0;
    let mut failed = 0;
    for requested_path in request.paths {
        let result = match normalize_source_path(&requested_path) {
            Ok(source_path) => import_source_path(state.clone(), source_path, None).await,
            Err(error) => Err(error),
        };
        match result {
            Ok(track) => {
                imported += 1;
                items.push(BatchImportItem {
                    path: requested_path,
                    track: Some(track),
                    error: None,
                });
            }
            Err(error) => {
                failed += 1;
                items.push(BatchImportItem {
                    path: requested_path,
                    track: None,
                    error: Some(BatchImportError {
                        status: error.status().as_u16(),
                        code: error.code(),
                        message: error.message().to_owned(),
                    }),
                });
            }
        }
    }

    Ok(Json(BatchImportResponse {
        items,
        imported,
        failed,
    }))
}

async fn get_track(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Result<Json<Track>, ApiError> {
    Ok(Json(load_track(&state, id).await?))
}

async fn load_track(state: &AppState, id: String) -> Result<Track, ApiError> {
    let path = state.database_path.clone();
    tokio::task::spawn_blocking(move || database::get(&path, &id))
        .await
        .map_err(|e| ApiError::internal(format!("曲情報の処理が中断されました: {e}")))??
        .ok_or_else(|| ApiError::not_found("ライブラリに登録された曲が見つかりません"))
}

async fn rescan_track(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Result<Json<Track>, ApiError> {
    let track = load_track(&state, id).await?;
    let expected = (track.id, track.source_path.clone());
    Ok(Json(
        import_source_path(state, track.source_path, Some(expected)).await?,
    ))
}

async fn relink_track(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(request): Json<ImportTrackRequest>,
) -> Result<Json<Track>, ApiError> {
    let new_path = normalize_source_path(&request.path)?;
    let track = load_track(&state, id).await?;
    let expected = (track.id, track.source_path);
    Ok(Json(
        import_source_path(state, new_path, Some(expected)).await?,
    ))
}

#[derive(Serialize)]
struct Candidate {
    path: String,
    size: Option<u64>,
    size_matches: bool,
    already_registered: bool,
}

#[derive(Serialize)]
struct CandidateResponse {
    items: Vec<Candidate>,
    truncated: bool,
}

/// 同じファイル名の候補を探す件数の上限
const RELINK_CANDIDATE_LIMIT: usize = 100;

async fn relink_candidates(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Result<Json<CandidateResponse>, ApiError> {
    let track = load_track(&state, id).await?;
    let filename = track
        .source_path
        .rsplit('/')
        .next()
        .ok_or_else(|| ApiError::internal("曲のファイル名を取得できません"))?
        .to_owned();
    let music = state.music.clone();
    let (found, truncated) = tokio::task::spawn_blocking(move || music.find_files_named(&filename, RELINK_CANDIDATE_LIMIT))
        .await
        .map_err(|e| ApiError::internal(format!("候補の検索が中断されました: {e}")))??;
    let paths: Vec<(String, Option<u64>)> = found
        .into_iter()
        .filter(|hit| hit.path != track.source_path && normalize_source_path(&hit.path).is_ok())
        .map(|hit| (hit.path, Some(hit.size)))
        .collect();
    let db_path = state.database_path.clone();
    let items = tokio::task::spawn_blocking(move || {
        let conn = database::open(&db_path)?;
        paths
            .into_iter()
            .map(|(path, size)| {
                let already_registered: bool = conn
                    .query_row(
                        "SELECT EXISTS(SELECT 1 FROM tracks WHERE source_path = ?1)",
                        [&path],
                        |row| row.get(0),
                    )
                    .map_err(|e| ApiError::internal(format!("登録状態を確認できません: {e}")))?;
                Ok(Candidate {
                    path,
                    size,
                    size_matches: size == Some(track.file_size),
                    already_registered,
                })
            })
            .collect::<Result<Vec<_>, ApiError>>()
    })
    .await
    .map_err(|e| ApiError::internal(format!("候補の確認が中断されました: {e}")))??;
    Ok(Json(CandidateResponse { items, truncated }))
}

/// 音楽フォルダのファイルを読んで、タグと音声情報をカタログに登録する。
/// `expected` は、既に登録された曲を読み直す（再スキャン・再リンク）ときの（ID, 登録済みのパス）
pub(crate) async fn import_source_path(
    state: AppState,
    source_path: String,
    expected: Option<(String, String)>,
) -> Result<Track, ApiError> {
    let music = state.music.clone();
    let relative = source_path.clone();
    let located = tokio::task::spawn_blocking(move || music.file_path(&relative))
        .await
        .map_err(|e| ApiError::internal(format!("ファイルの確認が中断されました: {e}")))?;
    let real = match located {
        Ok(real) => real,
        Err(SourceError::NotFound) => {
            // 登録済みの曲のファイルが無くなっていたら、参照切れとして記録する
            if let Some((id, old_path)) = &expected {
                if *old_path == source_path {
                    set_source_missing(&state, id.clone(), old_path.clone(), true).await?;
                }
            }
            return Err(SourceError::NotFound.into());
        }
        Err(error) => return Err(error.into()),
    };

    // 内容のハッシュ（SHA-256。同じ曲の突き合わせに使う）を読みながら計算し、タグを読む。
    // ファイルの更新日時は、読む前に測って残す（読んでいる間に書き換わっても、次の見張りで気づける）
    let (content_hash, metadata, modified_ms) = tokio::task::spawn_blocking(move || {
        use std::io::Read;
        let modified_ms = crate::watch::modified_ms(&real);
        let mut file = std::fs::File::open(&real).map_err(|e| ApiError::from(SourceError::from(e)))?;
        let mut hasher = sha2::Sha256::new();
        let mut buffer = vec![0u8; 1024 * 1024];
        loop {
            let read = file.read(&mut buffer).map_err(|e| ApiError::from(SourceError::from(e)))?;
            if read == 0 {
                break;
            }
            sha2::Digest::update(&mut hasher, &buffer[..read]);
        }
        let metadata = metadata::read(&real)?;
        Ok::<_, ApiError>((hex_digest(hasher), metadata, modified_ms))
    })
    .await
    .map_err(|e| ApiError::internal(format!("タグ解析が中断されました: {e}")))??;

    let db_path = state.database_path.clone();
    let track = tokio::task::spawn_blocking(move || {
        let mut track = database::upsert(
            &db_path,
            &source_path,
            &metadata,
            expected
                .as_ref()
                .map(|(id, path)| (id.as_str(), path.as_str())),
        )?;
        database::set_content_hash(&db_path, &track.id, &content_hash)?;
        if let Some(modified_ms) = modified_ms {
            database::set_source_modified(&db_path, &track.id, modified_ms)?;
        }
        track.content_hash = Some(content_hash);
        Ok::<Track, ApiError>(track)
    })
    .await
    .map_err(|e| ApiError::internal(format!("曲登録が中断されました: {e}")))??;

    Ok(track)
}

// 読み終わったハッシュ（SHA-256）を 16 進数（小文字）の文字列にする。
pub(crate) fn hex_digest(hasher: sha2::Sha256) -> String {
    sha2::Digest::finalize(hasher)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

#[derive(Deserialize)]
struct BackfillQuery {
    #[serde(default)]
    limit: Option<u32>,
}

#[derive(Serialize)]
struct BackfillReport {
    processed: u32,
    updated: u32,
    failed: u32,
}

// 同期の一覧：端末が比べ合わせるための、曲とプレイリストの一覧（`GET /api/v1/sync/manifest`）。
#[derive(Deserialize)]
struct SyncQuery {
    #[serde(default)]
    after: Option<String>,
    #[serde(default)]
    limit: Option<u32>,
}

// 同期の一覧のページ（`after` の後ろから `limit` 件。既定 500、1〜1000）。
async fn sync_manifest(
    State(state): State<AppState>,
    Query(query): Query<SyncQuery>,
) -> Result<Json<SyncManifest>, ApiError> {
    let path = state.database_path.clone();
    let limit = query.limit.unwrap_or(500).clamp(1, 1000);
    let manifest = tokio::task::spawn_blocking(move || {
        database::sync_manifest_page(&path, query.after.as_deref(), limit)
    })
    .await
    .map_err(|e| ApiError::internal(format!("同期の一覧が中断されました: {e}")))??;
    Ok(Json(manifest))
}

// ハッシュがまだ無い曲を少しずつ読み直し、ハッシュを付ける（メンテナンス用）。
// 1 回で最大 limit 件（1〜200、既定 50）。残りがあるかは、応答の processed が limit と同じかで判断する。
async fn backfill_hashes(
    State(state): State<AppState>,
    Query(query): Query<BackfillQuery>,
) -> Result<Json<BackfillReport>, ApiError> {
    let limit = query.limit.unwrap_or(50).clamp(1, 200);
    let path = state.database_path.clone();
    let targets = tokio::task::spawn_blocking(move || database::tracks_without_hash(&path, limit))
        .await
        .map_err(|e| ApiError::internal(format!("ハッシュ後付けが中断されました: {e}")))??;

    let mut report = BackfillReport {
        processed: 0,
        updated: 0,
        failed: 0,
    };
    for (id, source_path) in targets {
        report.processed += 1;
        // 再スキャンと同じ読み方で、タグと内容のハッシュを更新する
        match import_source_path(state.clone(), source_path.clone(), Some((id, source_path))).await {
            Ok(track) if track.content_hash.is_some() => report.updated += 1,
            _ => report.failed += 1,
        }
    }
    Ok(Json(report))
}

#[derive(Deserialize)]
struct HashQuery {
    hash: String,
}

#[derive(Serialize)]
struct HashMatches {
    items: Vec<Track>,
}

// 同じ内容（ハッシュ）の曲を探す。`GET /api/v1/library/tracks/by-hash?hash=<64 桁の 16 進数>`
async fn tracks_by_hash(
    State(state): State<AppState>,
    Query(query): Query<HashQuery>,
) -> Result<Json<HashMatches>, ApiError> {
    let hash = query.hash;
    let valid = hash.len() == 64 && hash.chars().all(|c| c.is_ascii_digit() || ('a'..='f').contains(&c));
    if !valid {
        return Err(ApiError::bad_request(
            "invalid_hash",
            "ハッシュは 64 桁の 16 進数（小文字）で指定してください",
        ));
    }
    let path = state.database_path.clone();
    let items = tokio::task::spawn_blocking(move || database::find_by_content_hash(&path, &hash))
        .await
        .map_err(|e| ApiError::internal(format!("ハッシュ検索が中断されました: {e}")))??;
    Ok(Json(HashMatches { items }))
}

// 音声の頼み方。quality は端末へのダウンロードのときだけ付く（F25。無ければ元の音質）
#[derive(Deserialize)]
struct AudioQuery {
    quality: Option<String>,
}

/// 応答に付ける、実際に返した品質の名前（端末は、これを保存の記録に残す）
const QUALITY_HEADER: &str = "x-mujica-quality";

async fn stream_track(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Query(query): Query<AudioQuery>,
    request_headers: HeaderMap,
) -> Result<Response, ApiError> {
    let quality = Quality::parse(query.quality.as_deref())
        .map_err(|message| ApiError::bad_request("invalid_quality", message))?;
    let track = load_track(&state, id).await?;

    // 品質を下げて、と頼まれたら変換したファイルを返す。変換しない曲（小さくならない曲）や、
    // 変換できないとき（ffmpeg が無い・元のファイルを取れない）は、下の元のファイルを返す流れに進む
    if let Some(kbps) = transcode::plan(quality, track.bitrate_kbps) {
        match transcoded_audio(&state, &track, kbps).await {
            Ok(path) => return transcoded_response(&path, quality, &request_headers).await,
            Err(TranscodeError::Unavailable) => {
                eprintln!("ffmpeg が無いので、元の音質で返します（曲 {}）", track.id);
            }
            Err(TranscodeError::Failed(message)) => {
                eprintln!("変換できないので、元の音質で返します（曲 {}）: {message}", track.id);
            }
        }
    }

    // 元の音質：音楽フォルダのファイルを、そのまま返す（途中からの読み込み Range に応える）
    let music = state.music.clone();
    let source_path = track.source_path.clone();
    let located = tokio::task::spawn_blocking(move || music.file_path(&source_path))
        .await
        .map_err(|e| ApiError::internal(format!("ファイルの確認が中断されました: {e}")))?;
    let path = match located {
        Ok(path) => path,
        Err(SourceError::NotFound) => {
            if !track.source_missing {
                set_source_missing(&state, track.id.clone(), track.source_path.clone(), true).await?;
            }
            return Err(SourceError::NotFound.into());
        }
        Err(error) => return Err(error.into()),
    };
    if track.source_missing {
        set_source_missing(&state, track.id.clone(), track.source_path.clone(), false).await?;
    }
    original_response(&path, &request_headers).await
}

/// 音声のファイルの種類（拡張子から決める）
fn audio_mime(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|ext| ext.to_str())
        .map(str::to_ascii_lowercase)
        .as_deref()
    {
        Some("mp3") => "audio/mpeg",
        Some("flac") => "audio/flac",
        Some("m4a" | "mp4") => "audio/mp4",
        Some("aac") => "audio/aac",
        Some("wav") => "audio/wav",
        Some("aiff" | "aif") => "audio/aiff",
        Some("ogg" | "opus" | "spx") => "audio/ogg",
        Some("ape") => "audio/x-ape",
        Some("mpc") => "audio/x-musepack",
        Some("wv") => "audio/x-wavpack",
        _ => "application/octet-stream",
    }
}

/// ファイルの `length` バイトを、前から少しずつ流す
fn file_stream(
    file: tokio::fs::File,
    length: u64,
) -> impl futures_util::Stream<Item = std::io::Result<axum::body::Bytes>> {
    futures_util::stream::try_unfold((file, length), |(mut file, remaining)| async move {
        if remaining == 0 {
            return Ok(None);
        }
        let mut buffer = vec![0u8; remaining.min(64 * 1024) as usize];
        let read = file.read(&mut buffer).await?;
        if read == 0 {
            // 流している途中でファイルが縮んだ
            return Err(std::io::Error::from(std::io::ErrorKind::UnexpectedEof));
        }
        buffer.truncate(read);
        Ok(Some((axum::body::Bytes::from(buffer), (file, remaining - read as u64))))
    })
}

/// 音楽フォルダのファイルを、そのまま返す。大きさを先に伝え、途中からの読み込み（Range）に応える。
/// iPhone は、Range に応えない音声を再生できない。`If-Range` が今のファイルと合わないときは、全体を返す
async fn original_response(path: &Path, request_headers: &HeaderMap) -> Result<Response, ApiError> {
    let read_error = |e: std::io::Error| ApiError::from(SourceError::from(e));
    let mut file = tokio::fs::File::open(path).await.map_err(read_error)?;
    let meta = file.metadata().await.map_err(read_error)?;
    let length = meta.len();
    let modified = meta
        .modified()
        .ok()
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|duration| duration.as_millis())
        .unwrap_or(0);
    // ファイルが書き換わると変わる目印（大きさと更新日時）
    let etag = format!("\"{length:x}-{modified:x}\"");
    let range = request_headers
        .get(header::RANGE)
        .filter(|_| {
            request_headers
                .get(header::IF_RANGE)
                .map_or(true, |value| value.to_str().ok() == Some(etag.as_str()))
        })
        .and_then(|value| value.to_str().ok())
        .and_then(|value| byte_range(value, length));
    let mut response = Response::builder()
        .header(header::CONTENT_TYPE, audio_mime(path))
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::ETAG, &etag)
        .header(QUALITY_HEADER, Quality::Original.as_str());
    let (start, size) = match range {
        None => (0, length),
        Some(Ok((start, end))) => {
            response = response
                .status(StatusCode::PARTIAL_CONTENT)
                .header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{length}"));
            (start, end - start + 1)
        }
        Some(Err(())) => {
            return Response::builder()
                .status(StatusCode::RANGE_NOT_SATISFIABLE)
                .header(header::CONTENT_RANGE, format!("bytes */{length}"))
                .body(Body::empty())
                .map_err(|e| ApiError::internal(format!("音声応答を作成できません: {e}")));
        }
    };
    if start > 0 {
        file.seek(std::io::SeekFrom::Start(start)).await.map_err(read_error)?;
    }
    response
        .header(header::CONTENT_LENGTH, size)
        .body(Body::from_stream(file_stream(file, size)))
        .map_err(|e| ApiError::internal(format!("音声応答を作成できません: {e}")))
}

// 変換したファイル（カタログの隣の transcode/ に置く）を用意する。元の音声は、音楽フォルダのファイルをそのまま使う
async fn transcoded_audio(state: &AppState, track: &Track, kbps: u32) -> Result<PathBuf, TranscodeError> {
    let cache_dir = state
        .database_path
        .parent()
        .map(|dir| dir.join("transcode"))
        .unwrap_or_else(|| PathBuf::from("transcode"));
    let name = transcode::cache_name(track.content_hash.as_deref(), &track.id, kbps);
    let music = state.music.clone();
    let source_path = track.source_path.clone();
    let source = tokio::task::spawn_blocking(move || music.file_path(&source_path))
        .await
        .map_err(|e| TranscodeError::Failed(format!("ファイルの確認が中断されました: {e}")))?
        .map_err(|e| TranscodeError::Failed(format!("元の音声を開けません: {e:?}")))?;
    transcode::transcoded(&cache_dir, &name, kbps, &source).await
}

// 変換したファイルを返す（大きさを先に伝え、端末のダウンロードの進み具合を出せるようにする）。
// 再生にも使うので、途中からの読み込み（Range）に応える。iPhone は、Range に応えない音声を再生できない
async fn transcoded_response(path: &Path, quality: Quality, request_headers: &HeaderMap) -> Result<Response, ApiError> {
    let read_error = |e: std::io::Error| ApiError::internal(format!("変換したファイルを読めません: {e}"));
    let mut file = tokio::fs::File::open(path).await.map_err(read_error)?;
    let length = file.metadata().await.map_err(read_error)?.len();
    // 変換し直したファイルの続きと混ぜないように、If-Range 付きは全体を返す（こちらは ETag を出していない）
    let range = request_headers
        .get(header::RANGE)
        .filter(|_| !request_headers.contains_key(header::IF_RANGE))
        .and_then(|value| value.to_str().ok())
        .and_then(|value| byte_range(value, length));
    let mut response = Response::builder()
        .header(header::CONTENT_TYPE, "audio/mp4")
        .header(header::ACCEPT_RANGES, "bytes")
        .header(QUALITY_HEADER, quality.as_str());
    let (start, size) = match range {
        None => (0, length),
        Some(Ok((start, end))) => {
            response = response
                .status(StatusCode::PARTIAL_CONTENT)
                .header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{length}"));
            (start, end - start + 1)
        }
        Some(Err(())) => {
            return Response::builder()
                .status(StatusCode::RANGE_NOT_SATISFIABLE)
                .header(header::CONTENT_RANGE, format!("bytes */{length}"))
                .body(Body::empty())
                .map_err(|e| ApiError::internal(format!("音声応答を作成できません: {e}")));
        }
    };
    file.seek(std::io::SeekFrom::Start(start)).await.map_err(read_error)?;
    let mut data = Vec::new();
    file.take(size).read_to_end(&mut data).await.map_err(read_error)?;
    response
        .header(header::CONTENT_LENGTH, data.len())
        .body(Body::from(data))
        .map_err(|e| ApiError::internal(format!("音声応答を作成できません: {e}")))
}

// 構文が分からない指定や複数範囲は無視し、有効な単一範囲だけを扱う。
fn byte_range(value: &str, length: u64) -> Option<Result<(u64, u64), ()>> {
    let (start, end) = value.strip_prefix("bytes=")?.split_once('-')?;
    if start.is_empty() {
        let suffix: u64 = end.parse().ok()?;
        return Some(if suffix == 0 || length == 0 {
            Err(())
        } else {
            Ok((length.saturating_sub(suffix), length - 1))
        });
    }
    let start: u64 = start.parse().ok()?;
    let end = if end.is_empty() {
        u64::MAX
    } else {
        end.parse().ok()?
    };
    if start > end {
        return None;
    }
    Some(if start >= length {
        Err(())
    } else {
        Ok((start, end.min(length - 1)))
    })
}

async fn set_source_missing(
    state: &AppState,
    id: String,
    source_path: String,
    missing: bool,
) -> Result<(), ApiError> {
    let path = state.database_path.clone();
    tokio::task::spawn_blocking(move || {
        database::set_source_missing(&path, &id, &source_path, missing)
    })
    .await
    .map_err(|e| ApiError::internal(format!("参照状態の更新が中断されました: {e}")))?
}

async fn remove_track(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Result<StatusCode, ApiError> {
    let path = state.database_path.clone();
    let removed = tokio::task::spawn_blocking(move || database::delete(&path, &id))
        .await
        .map_err(|e| ApiError::internal(format!("登録解除が中断されました: {e}")))??;
    if removed {
        Ok(StatusCode::NO_CONTENT)
    } else {
        Err(ApiError::not_found(
            "ライブラリに登録された曲が見つかりません",
        ))
    }
}

// 音楽フォルダの相対パスとして正しいかを確かめ、正規化した形を返す。
// 前後の `/` は取り除いてから判定する。
// 取り除いた形を返すので、`/a.flac` と `a.flac` は同じ曲（同じ source_path）になる。
pub(crate) fn normalize_source_path(path: &str) -> Result<String, ApiError> {
    let trimmed = path.trim_matches('/');
    if trimmed.trim().is_empty()
        || trimmed.contains('\\')
        || trimmed.contains('\0')
        || trimmed
            .split('/')
            .any(|part| part.is_empty() || part == "." || part == "..")
    {
        return Err(ApiError::bad_request(
            "invalid_source_path",
            "音楽フォルダの相対パスを指定してください",
        ));
    }
    let parsed = Path::new(trimmed);
    if parsed
        .components()
        .any(|component| !matches!(component, Component::Normal(_)))
    {
        return Err(ApiError::bad_request(
            "invalid_source_path",
            "相対パスに空要素や親フォルダ指定は使えません",
        ));
    }
    Ok(trimmed.to_owned())
}

#[cfg(test)]
mod tests {
    use super::{byte_range, normalize_source_path};

    // タグを付け直したときに、古い ID3 タグが後ろに残った MP3 も読める
    #[test]
    fn mp3_with_two_id3_tags_can_be_analyzed() {
        fn id3(version: u8, title: &str) -> Vec<u8> {
            let mut frame = b"TIT2".to_vec();
            frame.extend([0, 0, 0, title.len() as u8 + 1, 0, 0, 0]);
            frame.extend(title.as_bytes());
            // 後ろを余白で 2000 バイトまで広げる。形式の判定は、1 つ目のタグの後ろを 1024 バイトしか探さない
            frame.resize(2000, 0);
            let size = frame.len();
            let mut tag = vec![b'I', b'D', b'3', version, 0, 0, 0, 0, (size >> 7) as u8, (size & 0x7f) as u8];
            tag.extend(frame);
            tag
        }
        let mut bytes = id3(3, "new");
        bytes.extend(id3(4, "old"));
        for _ in 0..8 {
            // 128kbps・44.1kHz の無音のフレーム（417 バイト）
            bytes.extend([0xff, 0xfb, 0x90, 0x64]);
            bytes.extend([0u8; 413]);
        }
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("song.mp3");
        std::fs::write(&file, &bytes).unwrap();
        let metadata = crate::metadata::read(&file).unwrap();
        assert_eq!(metadata.format, "Mpeg");
        assert!(metadata.title.is_some());
    }

    #[test]
    fn content_hash_is_sha256_hex() {
        // SHA-256 の既知の値（"abc"）と同じになること
        use sha2::Digest;
        let mut hasher = sha2::Sha256::new();
        sha2::Digest::update(&mut hasher, b"abc");
        assert_eq!(
            super::hex_digest(hasher),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn byte_ranges_handle_boundaries_and_invalid_inputs() {
        assert_eq!(byte_range("bytes=2-5", 10), Some(Ok((2, 5))));
        assert_eq!(byte_range("bytes=8-", 10), Some(Ok((8, 9))));
        assert_eq!(byte_range("bytes=-3", 10), Some(Ok((7, 9))));
        assert_eq!(byte_range("bytes=10-", 10), Some(Err(())));
        assert_eq!(byte_range("bytes=-0", 10), Some(Err(())));
        assert_eq!(byte_range("bytes=5-2", 10), None);
        assert_eq!(byte_range("bytes=1-2,4-5", 10), None);
    }

    #[test]
    fn source_paths_reject_aliases_and_traversal() {
        assert_eq!(normalize_source_path("音楽/曲.flac").unwrap(), "音楽/曲.flac");
        // 前後の `/` は取り除いて、同じ形にそろえる
        assert_eq!(normalize_source_path("/音楽/曲.flac").unwrap(), "音楽/曲.flac");
        assert_eq!(normalize_source_path("音楽/").unwrap(), "音楽");
        for path in ["", "/", "//", "a//b", "a/./b", "a/../b", "a\\b", "a\0b"] {
            assert!(normalize_source_path(path).is_err(), "{path:?}");
        }
    }

    #[tokio::test]
    async fn only_the_app_window_may_read_responses() {
        use super::*;
        let temp = tempfile::tempdir().unwrap();
        let db = temp.path().join("catalog.sqlite");
        database::initialize(&db).unwrap();
        let state = AppState {
            database_path: Arc::new(db),
            music: Arc::new(crate::music::MusicDir::open(&std::env::temp_dir()).unwrap()),
        };
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let task = tokio::spawn(async move { axum::serve(listener, router(state)).await.unwrap() });
        let client = reqwest::Client::new();
        let allowed = |origin: &'static str| {
            let client = client.clone();
            async move {
                let response = client
                    .get(format!("http://{address}/api/v1/health"))
                    .header("Origin", origin)
                    .send()
                    .await
                    .unwrap();
                response
                    .headers()
                    .get("access-control-allow-origin")
                    .map(|value| value.to_str().unwrap().to_owned())
            }
        };
        // アプリの窓（macOS・Windows・開発中）には知らせる
        assert_eq!(
            allowed("tauri://localhost").await.as_deref(),
            Some("tauri://localhost")
        );
        assert_eq!(
            allowed("http://tauri.localhost").await.as_deref(),
            Some("http://tauri.localhost")
        );
        // ほかの Web サイトには知らせない（中身は読めないまま）
        assert_eq!(allowed("https://example.com").await, None);
        assert_eq!(allowed("http://localhost:3000").await, None);
        task.abort();
    }

    /// 試験用の場所：音楽フォルダ（`music/`）と、カタログのファイル。カタログの隣に、変換の置き場所もできる
    fn workspace() -> (tempfile::TempDir, std::path::PathBuf, std::path::PathBuf) {
        let temp = tempfile::tempdir().unwrap();
        let music = temp.path().join("music");
        std::fs::create_dir_all(&music).unwrap();
        let db = temp.path().join("catalog.sqlite");
        crate::database::initialize(&db).unwrap();
        (temp, music, db)
    }

    fn stream_state(music: &std::path::Path, db: &std::path::Path) -> super::AppState {
        super::AppState {
            database_path: std::sync::Arc::new(db.to_path_buf()),
            music: std::sync::Arc::new(crate::music::MusicDir::open(music).unwrap()),
        }
    }

    /// 音楽フォルダにファイルを置く（途中のフォルダも作る）
    fn place(music: &std::path::Path, path: &str, bytes: &[u8]) {
        let target = music.join(path);
        std::fs::create_dir_all(target.parent().unwrap()).unwrap();
        std::fs::write(target, bytes).unwrap();
    }

    fn register(db: &std::path::Path, sql: &str) {
        crate::database::open(db).unwrap().execute_batch(sql).unwrap();
    }

    #[tokio::test]
    async fn relink_candidates_report_matching_paths_without_changing_tracks() {
        use super::*;
        let (_temp, music, db) = workspace();
        place(&music, "new/song.flac", &[0; 42]);
        place(&music, "other/song.flac", &[0; 99]);
        place(&music, "new/song.flac.bak", &[0; 42]); // 名前が違うものは候補にしない
        place(&music, "new/Song.flac", &[0; 42]); // 大文字・小文字が違う名前も別
        register(&db, "INSERT INTO tracks(id, source_path, duration_ms, format, file_size) VALUES ('one', 'old/song.flac', 0, 'Flac', 42), ('two', 'other/song.flac', 0, 'Flac', 99)");
        let state = stream_state(&music, &db);
        let result = relink_candidates(State(state), AxumPath("one".into())).await.unwrap().0;
        assert!(!result.truncated);
        assert_eq!(result.items.len(), 2);
        assert_eq!(result.items[0].path, "new/song.flac");
        assert!(result.items[0].size_matches && !result.items[0].already_registered);
        assert_eq!(result.items[1].path, "other/song.flac");
        assert!(!result.items[1].size_matches && result.items[1].already_registered);
        assert_eq!(database::get(&db, "one").unwrap().unwrap().source_path, "old/song.flac");
    }

    #[tokio::test]
    async fn source_files_lists_the_music_folder_and_rejects_bad_paths() {
        use super::*;
        use axum::response::IntoResponse;
        let (_temp, music, db) = workspace();
        place(&music, "音楽/a.flac", &[0; 3]);
        place(&music, "音楽/.hidden.flac", &[0; 1]);
        place(&music, "root.mp3", &[0; 2]);
        let state = stream_state(&music, &db);

        // 先頭の `/` は取り除かれる。`/` だけの指定は、音楽フォルダの直下
        let Json(listing) = source_files(State(state.clone()), Query(SourceFilesQuery { path: "/音楽".into() })).await.unwrap();
        assert_eq!(listing.path, "音楽");
        assert_eq!(listing.entries.iter().map(|e| e.name.as_str()).collect::<Vec<_>>(), vec!["a.flac"]);
        let Json(root) = source_files(State(state.clone()), Query(SourceFilesQuery { path: "/".into() })).await.unwrap();
        assert_eq!(root.entries.iter().map(|e| e.name.as_str()).collect::<Vec<_>>(), vec!["音楽", "root.mp3"]);

        // 音楽フォルダの外を指すパスは断り、無いフォルダは 404
        let bad = source_files(State(state.clone()), Query(SourceFilesQuery { path: "a/../b".into() })).await.err().unwrap();
        assert_eq!((bad.status(), bad.code()), (StatusCode::BAD_REQUEST, "invalid_source_path"));
        let missing = source_files(State(state), Query(SourceFilesQuery { path: "none".into() })).await.err().unwrap();
        assert_eq!(missing.into_response().status(), StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn stream_answers_range_requests_from_the_file() {
        use super::*;
        let (_temp, music, db) = workspace();
        place(&music, "a.flac", b"0123456789");
        register(&db, "INSERT INTO tracks(id, source_path, duration_ms, format, file_size) VALUES ('one', 'a.flac', 0, 'Flac', 10)");
        let state = stream_state(&music, &db);
        let get = |range: Option<&str>, if_range: Option<&str>| {
            let state = state.clone();
            let mut headers = HeaderMap::new();
            if let Some(range) = range {
                headers.insert(header::RANGE, range.parse().unwrap());
            }
            if let Some(tag) = if_range {
                headers.insert(header::IF_RANGE, tag.parse().unwrap());
            }
            async move { stream_track(State(state), AxumPath("one".into()), Query(AudioQuery { quality: None }), headers).await.unwrap() }
        };
        let body = |response: Response| async move { axum::body::to_bytes(response.into_body(), usize::MAX).await.unwrap() };

        // 全体：種類・大きさ・Range に応えること・変わったと分かる目印を付けて返す
        let whole = get(None, None).await;
        assert_eq!(whole.status(), StatusCode::OK);
        assert_eq!(whole.headers()[header::CONTENT_TYPE], "audio/flac");
        assert_eq!(whole.headers()[header::CONTENT_LENGTH], "10");
        assert_eq!(whole.headers()[header::ACCEPT_RANGES], "bytes");
        assert_eq!(whole.headers()[QUALITY_HEADER], "original");
        let etag = whole.headers()[header::ETAG].to_str().unwrap().to_owned();
        assert_eq!(&body(whole).await[..], b"0123456789");

        // 途中から（2〜5 バイト目、8 バイト目から最後、最後の 3 バイト）
        for (range, content_range, expected) in [
            ("bytes=2-5", "bytes 2-5/10", "2345"),
            ("bytes=8-", "bytes 8-9/10", "89"),
            ("bytes=-3", "bytes 7-9/10", "789"),
        ] {
            let partial = get(Some(range), None).await;
            assert_eq!(partial.status(), StatusCode::PARTIAL_CONTENT, "{range}");
            assert_eq!(partial.headers()[header::CONTENT_RANGE], content_range, "{range}");
            assert_eq!(partial.headers()[header::CONTENT_LENGTH], expected.len().to_string().as_str(), "{range}");
            assert_eq!(&body(partial).await[..], expected.as_bytes(), "{range}");
        }
        // 範囲が大きさを超えるときは 416
        let beyond = get(Some("bytes=10-"), None).await;
        assert_eq!(beyond.status(), StatusCode::RANGE_NOT_SATISFIABLE);
        assert_eq!(beyond.headers()[header::CONTENT_RANGE], "bytes */10");

        // If-Range：今のファイルと合う目印なら Range に応え、合わなければ（ファイルが変わっていたら）全体を返す
        let same = get(Some("bytes=2-5"), Some(&etag)).await;
        assert_eq!(same.status(), StatusCode::PARTIAL_CONTENT);
        let changed = get(Some("bytes=2-5"), Some("\"changed\"")).await;
        assert_eq!(changed.status(), StatusCode::OK);
        assert_eq!(&body(changed).await[..], b"0123456789");

        // ファイルが書き換わると、目印も変わる
        place(&music, "a.flac", b"abcdefghijkl");
        let rewritten = get(None, None).await;
        assert_ne!(rewritten.headers()[header::ETAG].to_str().unwrap(), etag);
        assert_eq!(&body(rewritten).await[..], b"abcdefghijkl");
    }

    #[tokio::test]
    async fn audio_type_follows_the_extension() {
        for (name, mime) in [("a.mp3", "audio/mpeg"), ("a.FLAC", "audio/flac"), ("a.m4a", "audio/mp4"), ("a.wav", "audio/wav"), ("a.opus", "audio/ogg"), ("a.unknown", "application/octet-stream"), ("noext", "application/octet-stream")] {
            assert_eq!(super::audio_mime(std::path::Path::new(name)), mime, "{name}");
        }
    }

    // 品質を頼まれたら AAC に変換して返す。小さくならない曲・変換できない曲は、元のファイルを返す（F25）
    #[tokio::test]
    async fn stream_returns_converted_audio_only_when_it_helps() {
        use super::*;
        let ffmpeg = std::process::Command::new("ffmpeg").arg("-version").output();
        if ffmpeg.map(|o| !o.status.success()).unwrap_or(true) {
            eprintln!("ffmpeg が無いので、このテストは飛ばします");
            return;
        }
        let (temp, music, db) = workspace();
        // 5 秒の 320kbps の MP3 を作り、音楽フォルダに置く
        let mp3 = temp.path().join("made.mp3");
        let made = std::process::Command::new("ffmpeg")
            .args(["-nostdin", "-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=5", "-c:a", "libmp3lame", "-b:a", "320k"])
            .arg(&mp3)
            .status()
            .unwrap();
        if !made.success() {
            eprintln!("MP3 を作れない ffmpeg なので、このテストは飛ばします");
            return;
        }
        let bytes = std::fs::read(&mp3).unwrap();
        let original_len = bytes.len();
        place(&music, "song.mp3", &bytes);
        place(&music, "song-128.mp3", &bytes);
        place(&music, "broken.mp3", b"not audio");
        register(&db, "INSERT INTO tracks(id, source_path, duration_ms, format, file_size, bitrate_kbps) VALUES ('hi', 'song.mp3', 5000, 'Mpeg', 1, 320);
             INSERT INTO tracks(id, source_path, duration_ms, format, file_size, bitrate_kbps) VALUES ('lo', 'song-128.mp3', 5000, 'Mpeg', 1, 128);
             INSERT INTO tracks(id, source_path, duration_ms, format, file_size, bitrate_kbps) VALUES ('bad', 'broken.mp3', 5000, 'Mpeg', 1, 320);");
        let get_audio = |id: &str, quality: &str| {
            let state = stream_state(&music, &db);
            let id = id.to_owned();
            let quality = Some(quality.to_owned());
            async move { stream_track(State(state), AxumPath(id), Query(AudioQuery { quality }), HeaderMap::new()).await.unwrap() }
        };

        // 320kbps の曲を「標準」で頼むと、AAC（audio/mp4）に変換して、小さくして返す
        let converted = get_audio("hi", "standard").await;
        assert_eq!(converted.headers()[header::CONTENT_TYPE], "audio/mp4");
        assert_eq!(converted.headers()[QUALITY_HEADER], "standard");
        let body = axum::body::to_bytes(converted.into_body(), usize::MAX).await.unwrap();
        assert!(body.len() < original_len, "標準は元より小さい: {} / {original_len}", body.len());
        assert!(temp.path().join("transcode").read_dir().unwrap().count() >= 1, "変換したファイルを置いて使い回す");

        // 128kbps の曲は、変換しても小さくならないので、元のファイルのまま
        let low = get_audio("lo", "standard").await;
        assert_eq!(low.headers()[QUALITY_HEADER], "original");
        assert_eq!(axum::body::to_bytes(low.into_body(), usize::MAX).await.unwrap().len(), original_len);

        // 変換できない（音声ではない）ときも、保存はできるよう元のファイルを返す
        let broken = get_audio("bad", "saver").await;
        assert_eq!(broken.headers()[QUALITY_HEADER], "original");
        assert_eq!(&axum::body::to_bytes(broken.into_body(), usize::MAX).await.unwrap()[..], b"not audio");

        // 知らない品質はエラー
        let state = stream_state(&music, &db);
        let error = stream_track(State(state), AxumPath("hi".into()), Query(AudioQuery { quality: Some("best".into()) }), HeaderMap::new()).await;
        assert!(error.is_err());
    }

    #[tokio::test]
    async fn stream_marks_a_track_missing_when_its_file_is_gone_and_clears_it_when_it_returns() {
        use super::*;
        use axum::response::IntoResponse;
        let (_temp, music, db) = workspace();
        register(&db, "INSERT INTO tracks(id, source_path, duration_ms, format, file_size) VALUES ('gone', 'missing.flac', 0, 'Flac', 10)");
        let state = stream_state(&music, &db);

        let result = stream_track(State(state.clone()), AxumPath("gone".into()), Query(AudioQuery { quality: None }), HeaderMap::new()).await;
        let error = result.err().expect("ファイルが無ければ音声を返さない");
        assert_eq!(error.into_response().status(), StatusCode::NOT_FOUND);
        // 参照切れとして記録される
        assert!(database::get(&db, "gone").unwrap().unwrap().source_missing);

        // ファイルが戻れば、聴けて、参照切れも直る
        place(&music, "missing.flac", b"0123456789");
        stream_track(State(state), AxumPath("gone".into()), Query(AudioQuery { quality: None }), HeaderMap::new()).await.unwrap();
        assert!(!database::get(&db, "gone").unwrap().unwrap().source_missing);
    }

    #[tokio::test]
    async fn stream_refuses_a_folder_and_does_not_mark_it_missing() {
        use super::*;
        use axum::response::IntoResponse;
        let (_temp, music, db) = workspace();
        std::fs::create_dir_all(music.join("album")).unwrap();
        register(&db, "INSERT INTO tracks(id, source_path, duration_ms, format, file_size) VALUES ('dir', 'album', 0, 'Flac', 10)");
        let state = stream_state(&music, &db);
        let error = stream_track(State(state), AxumPath("dir".into()), Query(AudioQuery { quality: None }), HeaderMap::new()).await.err().unwrap();
        assert_eq!(error.into_response().status(), StatusCode::BAD_REQUEST);
        assert!(!database::get(&db, "dir").unwrap().unwrap().source_missing);
    }

    // 1 秒の無音の WAV（8kHz・8bit・モノラル）。タグ読み取りが通る最小の音声
    fn silent_wav_one_second() -> Vec<u8> {
        let frames: u32 = 8000;
        let mut bytes = Vec::with_capacity(44 + frames as usize);
        bytes.extend_from_slice(b"RIFF");
        bytes.extend_from_slice(&(36 + frames).to_le_bytes());
        bytes.extend_from_slice(b"WAVEfmt ");
        bytes.extend_from_slice(&16u32.to_le_bytes());
        bytes.extend_from_slice(&1u16.to_le_bytes());
        bytes.extend_from_slice(&1u16.to_le_bytes());
        bytes.extend_from_slice(&8000u32.to_le_bytes());
        bytes.extend_from_slice(&8000u32.to_le_bytes());
        bytes.extend_from_slice(&1u16.to_le_bytes());
        bytes.extend_from_slice(&8u16.to_le_bytes());
        bytes.extend_from_slice(b"data");
        bytes.extend_from_slice(&frames.to_le_bytes());
        bytes.resize(bytes.len() + frames as usize, 128);
        bytes
    }

    #[tokio::test]
    async fn relink_moves_the_track_to_the_new_path_and_keeps_its_id() {
        use super::*;
        let (_temp, music, db) = workspace();
        place(&music, "moved/a.wav", &silent_wav_one_second());
        register(&db, "INSERT INTO tracks(id, source_path, duration_ms, format, file_size) VALUES ('one', 'a.wav', 0, 'Wav', 10)");
        let state = stream_state(&music, &db);

        // 移動先のパスに付け替える。曲の ID は変わらず、参照先だけが新しいパスになる
        let Json(track) = relink_track(State(state), AxumPath("one".into()), Json(ImportTrackRequest { path: "moved/a.wav".into() }))
            .await
            .unwrap();
        assert_eq!(track.id, "one");
        assert_eq!(track.source_path, "moved/a.wav");
        let stored = database::get(&db, "one").unwrap().unwrap();
        assert_eq!(stored.source_path, "moved/a.wav");
        assert!(!stored.source_missing);
    }

    #[tokio::test]
    async fn relink_to_a_missing_path_keeps_the_old_path() {
        use super::*;
        use axum::response::IntoResponse;
        let (_temp, music, db) = workspace();
        register(&db, "INSERT INTO tracks(id, source_path, duration_ms, format, file_size) VALUES ('one', 'a.flac', 0, 'Flac', 10)");
        let state = stream_state(&music, &db);

        // 移動先に無いファイルを指定したら、404 で返し、今の参照先はそのまま残す
        let error = relink_track(State(state), AxumPath("one".into()), Json(ImportTrackRequest { path: "missing.flac".into() }))
            .await
            .err()
            .expect("移動先が無ければ失敗する");
        assert_eq!(error.into_response().status(), StatusCode::NOT_FOUND);
        let stored = database::get(&db, "one").unwrap().unwrap();
        assert_eq!(stored.source_path, "a.flac");
    }

    #[tokio::test]
    async fn rescan_reads_the_file_again_and_keeps_the_id() {
        use super::*;
        let (_temp, music, db) = workspace();
        let wav = silent_wav_one_second();
        place(&music, "a.wav", &wav);
        // 登録時には長さが 0 のまま（読み直すと、実際の長さと内容の指紋が入る）
        register(&db, "INSERT INTO tracks(id, source_path, duration_ms, format, file_size) VALUES ('one', 'a.wav', 0, 'Wav', 10)");
        let state = stream_state(&music, &db);

        let Json(track) = rescan_track(State(state), AxumPath("one".into())).await.unwrap();
        assert_eq!(track.id, "one");
        assert_eq!(track.source_path, "a.wav");
        assert!(track.duration_ms > 0, "読み直したので長さが入っている");
        let stored = database::get(&db, "one").unwrap().unwrap();
        assert!(stored.duration_ms > 0);
        assert!(!stored.source_missing);
        // 内容の指紋（SHA-256）は、ファイルの中身から計算される
        let expected = {
            let mut hasher = sha2::Sha256::new();
            sha2::Digest::update(&mut hasher, &wav);
            hex_digest(hasher)
        };
        assert_eq!(stored.content_hash.as_deref(), Some(expected.as_str()));
    }

    #[tokio::test]
    async fn rescan_marks_the_track_missing_when_the_file_is_gone() {
        use super::*;
        use axum::response::IntoResponse;
        let (_temp, music, db) = workspace();
        register(&db, "INSERT INTO tracks(id, source_path, duration_ms, format, file_size) VALUES ('gone', 'missing.flac', 0, 'Flac', 10)");
        let state = stream_state(&music, &db);

        let error = rescan_track(State(state), AxumPath("gone".into()))
            .await
            .err()
            .expect("ファイルが無ければ読み直せない");
        assert_eq!(error.into_response().status(), StatusCode::NOT_FOUND);
        // 参照切れとして記録し、曲そのものは残す
        let stored = database::get(&db, "gone").unwrap().unwrap();
        assert!(stored.source_missing);
    }

    #[tokio::test]
    async fn transcoded_audio_answers_range_requests() {
        use super::*;
        let temp = tempfile::tempdir().unwrap();
        let file = temp.path().join("a.m4a");
        std::fs::write(&file, b"0123456789").unwrap();
        for (range, status, content_range, body) in [
            (None, StatusCode::OK, None, "0123456789"),
            (Some("bytes=0-1"), StatusCode::PARTIAL_CONTENT, Some("bytes 0-1/10"), "01"),
            (Some("bytes=4-"), StatusCode::PARTIAL_CONTENT, Some("bytes 4-9/10"), "456789"),
            (Some("bytes=-3"), StatusCode::PARTIAL_CONTENT, Some("bytes 7-9/10"), "789"),
            (Some("bytes=10-"), StatusCode::RANGE_NOT_SATISFIABLE, Some("bytes */10"), ""),
        ] {
            let mut headers = HeaderMap::new();
            if let Some(range) = range {
                headers.insert(header::RANGE, range.parse().unwrap());
            }
            let response = transcoded_response(&file, Quality::Standard, &headers).await.unwrap();
            assert_eq!(response.status(), status, "{range:?}");
            let found = response.headers().get(header::CONTENT_RANGE).map(|v| v.to_str().unwrap().to_owned());
            assert_eq!(found.as_deref(), content_range, "{range:?}");
            let bytes = axum::body::to_bytes(response.into_body(), 100).await.unwrap();
            assert_eq!(bytes.as_ref(), body.as_bytes(), "{range:?}");
        }
    }

    #[tokio::test]
    async fn sync_manifest_page_size_is_clamped_between_one_and_a_thousand() {
        use super::*;
        let temp = tempfile::tempdir().unwrap();
        let db = temp.path().join("catalog.sqlite");
        database::initialize(&db).unwrap();
        let conn = database::open(&db).unwrap();
        for n in 1..=3 {
            conn.execute(
                "INSERT INTO tracks(id, source_path, duration_ms, format, file_size) VALUES (?1, ?2, 0, 'Wav', 1)",
                rusqlite::params![format!("t{n}"), format!("t{n}.wav")],
            )
            .unwrap();
        }
        let state = stream_state(temp.path(), &db);

        // 0 件の指定は 1 件に直す（続きがあるので next_after も付く）
        let Json(page) = sync_manifest(
            State(state.clone()),
            Query(SyncQuery {
                after: None,
                limit: Some(0),
            }),
        )
        .await
        .unwrap();
        assert_eq!(page.tracks.len(), 1);
        assert!(page.next_after.is_some());

        // 指定しなければ既定の 500 件。3 曲なら全部入り、続きは無い
        let Json(page) = sync_manifest(
            State(state),
            Query(SyncQuery {
                after: None,
                limit: None,
            }),
        )
        .await
        .unwrap();
        assert_eq!(page.tracks.len(), 3);
        assert!(page.next_after.is_none());
    }
}
