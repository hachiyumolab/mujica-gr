use std::path::{Component, Path, PathBuf};
use std::sync::Arc;

use axum::body::Body;
use axum::extract::{Path as AxumPath, Query, State};
use axum::http::{header, HeaderMap, HeaderName, StatusCode};
use axum::response::Response;
use axum::routing::{get, post};
use axum::{Json, Router};
use reqwest::Client;
use serde::Deserialize;
use tokio::io::AsyncWriteExt;

use crate::database;
use crate::error::ApiError;
use crate::metadata;
use crate::models::{
    BatchImportError, BatchImportItem, BatchImportRequest, BatchImportResponse, Health,
    ImportTrackRequest, Track, TrackList,
};

#[derive(Clone)]
pub struct AppState {
    pub database_path: Arc<PathBuf>,
    pub qi_drive_url: Arc<str>,
    pub http: Client,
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
        .route("/api/v1/library/tracks/{id}/cover", get(track_cover))
        .route("/api/v1/library/tracks/{id}/rescan", post(rescan_track))
        .route("/api/v1/library/tracks/{id}/relink", post(relink_track))
        .merge(crate::playlists::router())
        .merge(crate::history::router())
        .merge(crate::imports::router())
        .with_state(state)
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

async fn source_files(
    State(state): State<AppState>,
    Query(query): Query<SourceFilesQuery>,
) -> Result<Response, ApiError> {
    let path = if query.path.is_empty() {
        String::new()
    } else {
        normalize_source_path(&query.path)?
    };
    let url = format!("{}/api/v1/files", state.qi_drive_url.trim_end_matches('/'));
    let upstream = state
        .http
        .get(url)
        .query(&[("path", path)])
        .send()
        .await
        .map_err(|e| {
            ApiError::bad_gateway(
                "qi_drive_unreachable",
                format!("Qi Drive に接続できません: {e}"),
            )
        })?;
    let status = upstream.status();
    let content_type = upstream.headers().get(header::CONTENT_TYPE).cloned();
    let mut response = Response::builder().status(status);
    if let Some(value) = content_type {
        response = response.header(header::CONTENT_TYPE, value);
    }
    response
        .body(Body::from_stream(upstream.bytes_stream()))
        .map_err(|e| ApiError::internal(format!("フォルダ一覧の応答を作成できません: {e}")))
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

pub(crate) async fn import_source_path(
    state: AppState,
    source_path: String,
    expected: Option<(String, String)>,
) -> Result<Track, ApiError> {
    let temp_file = tempfile::NamedTempFile::new()
        .map_err(|e| ApiError::internal(format!("タグ解析用の一時ファイルを作れません: {e}")))?;
    let mut output = tokio::fs::File::from_std(
        temp_file
            .reopen()
            .map_err(|e| ApiError::internal(format!("一時ファイルを開けません: {e}")))?,
    );

    let content_url = format!(
        "{}/api/v1/content",
        state.qi_drive_url.trim_end_matches('/')
    );
    let mut response = state
        .http
        .get(content_url)
        .timeout(std::time::Duration::from_secs(600))
        .query(&[("path", source_path.as_str())])
        .send()
        .await
        .map_err(|e| {
            ApiError::bad_gateway(
                "qi_drive_unreachable",
                format!("Qi Drive に接続できません: {e}"),
            )
        })?;

    if !response.status().is_success() {
        let status = if response.status() == StatusCode::NOT_FOUND {
            if let Some((id, old_path)) = &expected {
                if *old_path == source_path {
                    set_source_missing(&state, id.clone(), old_path.clone(), true).await?;
                }
            }
            StatusCode::NOT_FOUND
        } else {
            StatusCode::BAD_GATEWAY
        };
        return Err(ApiError::new(
            status,
            "qi_drive_file_unavailable",
            format!(
                "Qi Drive からファイルを取得できません（HTTP {}）",
                response.status()
            ),
        ));
    }

    while let Some(chunk) = response.chunk().await.map_err(|e| {
        ApiError::bad_gateway(
            "qi_drive_read_failed",
            format!("Qi Drive の読み込みに失敗しました: {e}"),
        )
    })? {
        output.write_all(&chunk).await.map_err(|e| {
            ApiError::internal(format!("タグ解析用の一時ファイルに書けません: {e}"))
        })?;
    }
    output
        .flush()
        .await
        .map_err(|e| ApiError::internal(format!("タグ解析用ファイルを書き終えられません: {e}")))?;
    drop(output);

    let metadata = tokio::task::spawn_blocking(move || metadata::read(temp_file.path()))
        .await
        .map_err(|e| ApiError::internal(format!("タグ解析が中断されました: {e}")))??;

    let db_path = state.database_path.clone();
    let track = tokio::task::spawn_blocking(move || {
        database::upsert(
            &db_path,
            &source_path,
            &metadata,
            expected
                .as_ref()
                .map(|(id, path)| (id.as_str(), path.as_str())),
        )
    })
    .await
    .map_err(|e| ApiError::internal(format!("曲登録が中断されました: {e}")))??;

    Ok(track)
}

async fn stream_track(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    request_headers: HeaderMap,
) -> Result<Response, ApiError> {
    let track = load_track(&state, id).await?;

    let content_url = format!(
        "{}/api/v1/content",
        state.qi_drive_url.trim_end_matches('/')
    );
    let mut upstream_request = state
        .http
        .get(content_url)
        .header(header::ACCEPT_ENCODING, "identity")
        .query(&[("path", track.source_path.as_str())]);
    if let Some(range) = request_headers.get(header::RANGE) {
        upstream_request = upstream_request.header(header::RANGE, range);
    }
    if let Some(if_range) = request_headers.get(header::IF_RANGE) {
        upstream_request = upstream_request.header(header::IF_RANGE, if_range);
    }

    let upstream = upstream_request.send().await.map_err(|e| {
        ApiError::bad_gateway(
            "qi_drive_unreachable",
            format!("Qi Drive に接続できません: {e}"),
        )
    })?;
    let status = upstream.status();
    if status == StatusCode::NOT_FOUND && !track.source_missing {
        set_source_missing(&state, track.id.clone(), track.source_path.clone(), true).await?;
    } else if status.is_success() && track.source_missing {
        set_source_missing(&state, track.id.clone(), track.source_path.clone(), false).await?;
    }
    if !status.is_success() && status != StatusCode::RANGE_NOT_SATISFIABLE {
        let mapped_status = if status == StatusCode::NOT_FOUND {
            StatusCode::NOT_FOUND
        } else {
            StatusCode::BAD_GATEWAY
        };
        return Err(ApiError::new(
            mapped_status,
            "qi_drive_stream_failed",
            format!("Qi Drive から音声を取得できません（HTTP {status}）"),
        ));
    }

    let source_headers = upstream.headers().clone();
    if status == StatusCode::OK
        && !request_headers.contains_key(header::IF_RANGE)
        && !source_headers.contains_key(header::CONTENT_ENCODING)
    {
        if let (Some(range), Some(length)) = (
            request_headers
                .get(header::RANGE)
                .and_then(|value| value.to_str().ok()),
            upstream.content_length(),
        ) {
            match byte_range(range, length) {
                Some(Ok((start, end))) => return partial_audio(upstream, start, end, length),
                Some(Err(())) => {
                    return Response::builder()
                        .status(StatusCode::RANGE_NOT_SATISFIABLE)
                        .header(header::CONTENT_RANGE, format!("bytes */{length}"))
                        .body(Body::empty())
                        .map_err(|e| ApiError::internal(format!("音声応答を作成できません: {e}")));
                }
                None => {}
            }
        }
    }
    let body = Body::from_stream(upstream.bytes_stream());
    let mut response = Response::builder().status(status);
    for name in [
        header::CONTENT_TYPE,
        header::CONTENT_ENCODING,
        header::CONTENT_LENGTH,
        header::CONTENT_RANGE,
        header::ACCEPT_RANGES,
        header::ETAG,
        header::LAST_MODIFIED,
    ] {
        copy_header(response.headers_mut(), &source_headers, name);
    }
    if status == StatusCode::OK
        && source_headers.contains_key(header::CONTENT_LENGTH)
        && !source_headers.contains_key(header::CONTENT_ENCODING)
    {
        if let Some(headers) = response.headers_mut() {
            headers.insert(
                header::ACCEPT_RANGES,
                axum::http::HeaderValue::from_static("bytes"),
            );
        }
    }
    response
        .body(body)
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

fn partial_audio(
    upstream: reqwest::Response,
    start: u64,
    end: u64,
    length: u64,
) -> Result<Response, ApiError> {
    let size = end - start + 1;
    let mut response = Response::builder()
        .status(StatusCode::PARTIAL_CONTENT)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(
            header::CONTENT_RANGE,
            format!("bytes {start}-{end}/{length}"),
        )
        .header(header::CONTENT_LENGTH, size);
    for name in [header::CONTENT_TYPE, header::ETAG, header::LAST_MODIFIED] {
        copy_header(response.headers_mut(), upstream.headers(), name);
    }
    let stream = futures_util::stream::try_unfold(
        (upstream, start, size),
        |(mut upstream, mut skip, remaining)| async move {
            if remaining == 0 {
                return Ok(None);
            }
            while let Some(chunk) = upstream.chunk().await.map_err(std::io::Error::other)? {
                if skip >= chunk.len() as u64 {
                    skip -= chunk.len() as u64;
                    continue;
                }
                let offset = skip as usize;
                let count = remaining.min((chunk.len() - offset) as u64);
                let bytes = chunk.slice(offset..offset + count as usize);
                return Ok(Some((bytes, (upstream, 0, remaining - count))));
            }
            Err(std::io::Error::from(std::io::ErrorKind::UnexpectedEof))
        },
    );
    response
        .body(Body::from_stream(stream))
        .map_err(|e| ApiError::internal(format!("音声応答を作成できません: {e}")))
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

async fn track_cover(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Result<Response, ApiError> {
    let path = state.database_path.clone();
    let (mime, data) = tokio::task::spawn_blocking(move || database::cover(&path, &id))
        .await
        .map_err(|e| ApiError::internal(format!("ジャケット取得が中断されました: {e}")))??
        .ok_or_else(|| ApiError::not_found("ジャケット画像が見つかりません"))?;
    Response::builder()
        .header(header::CONTENT_TYPE, mime)
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .body(Body::from(data))
        .map_err(|e| ApiError::internal(format!("ジャケット応答を作成できません: {e}")))
}

fn copy_header(destination: Option<&mut HeaderMap>, source: &HeaderMap, name: HeaderName) {
    if let (Some(destination), Some(value)) = (destination, source.get(&name)) {
        destination.insert(name, value.clone());
    }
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

pub(crate) fn normalize_source_path(path: &str) -> Result<String, ApiError> {
    if path.trim().is_empty()
        || path.contains('\\')
        || path
            .split('/')
            .any(|part| part.is_empty() || part == "." || part == "..")
    {
        return Err(ApiError::bad_request(
            "invalid_source_path",
            "Qi Drive の相対パスを指定してください",
        ));
    }
    let parsed = Path::new(path);
    if parsed
        .components()
        .any(|component| !matches!(component, Component::Normal(_)))
    {
        return Err(ApiError::bad_request(
            "invalid_source_path",
            "相対パスに空要素や親フォルダ指定は使えません",
        ));
    }
    Ok(path.to_owned())
}

#[cfg(test)]
mod tests {
    use super::{byte_range, normalize_source_path};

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
        assert!(normalize_source_path("音楽/曲.flac").is_ok());
        for path in ["", "/a", "a//b", "a/./b", "a/../b", "a/", "a\\b"] {
            assert!(normalize_source_path(path).is_err(), "{path}");
        }
    }
}
