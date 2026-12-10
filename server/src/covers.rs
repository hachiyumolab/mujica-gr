//! ジャケット画像の配信。細い回線でも一覧が出るように、表示の大きさに合わせた縮小版を作り、端末に使い回してもらう。
//!
//! - `?size=160|480|960` で、長い辺がその大きさの JPEG を返す（元より大きくはしない）。指定が無ければ元の画像のまま。
//! - `?v=<cover_hash>` が今の画像の指紋と合うときは、端末にずっと使い回してよいと伝える（画像が変われば指紋＝URL が変わる）。
//! - 縮小には ffmpeg を使う。作った画像は、カタログの隣の `thumbs/` に置いて使い回す。
//!   作れないとき（ffmpeg が無い・読めない画像）は元の画像を返し、そのときは長く覚えさせない。

use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use axum::body::Body;
use axum::extract::{Path as AxumPath, Query, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::Response;
use serde::Deserialize;
use tokio::sync::Semaphore;

use crate::api::AppState;
use crate::database;
use crate::error::ApiError;
use crate::transcode;

/// 頼める大きさ（一覧の行・カードや下の帯・大きな再生画面）。
const SIZES: [u32; 3] = [160, 480, 960];
/// 同時に縮小する数。音声の変換とは別に数える（曲の変換中も、一覧の画像は待たせない）。
const MAX_PARALLEL: usize = 2;
const KEEP_FOREVER: &str = "private, max-age=31536000, immutable";
const CHECK_EVERY_TIME: &str = "private, no-cache";

#[derive(Deserialize)]
pub struct CoverQuery {
    size: Option<u32>,
    v: Option<String>,
}

pub async fn track_cover(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Query(query): Query<CoverQuery>,
    request_headers: HeaderMap,
) -> Result<Response, ApiError> {
    if query.size.is_some_and(|size| !SIZES.contains(&size)) {
        return Err(ApiError::bad_request(
            "invalid_size",
            "ジャケットの大きさは 160・480・960 のどれかを指定してください",
        ));
    }
    let hash = {
        let (path, id) = (state.database_path.clone(), id.clone());
        blocking(move || database::cover_fingerprint(&path, &id)).await?
    }
    .ok_or_else(not_found)?;

    let etag = format!("\"{hash}-{}\"", query.size.unwrap_or(0));
    let cache = if query.v.as_deref() == Some(hash.as_str()) {
        KEEP_FOREVER
    } else {
        CHECK_EVERY_TIME
    };
    let known = request_headers
        .get(header::IF_NONE_MATCH)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| value.split(',').any(|tag| tag.trim().trim_start_matches("W/") == etag));
    if known {
        return Response::builder()
            .status(StatusCode::NOT_MODIFIED)
            .header(header::ETAG, etag)
            .header(header::CACHE_CONTROL, cache)
            .body(Body::empty())
            .map_err(build_error);
    }

    let thumb = query.size.map(|size| (size, thumb_path(&state.database_path, &hash, size)));
    // 作ってある縮小版があれば、大きな元の画像は読まない
    if let Some((_, path)) = &thumb {
        if let Ok(data) = tokio::fs::read(path).await {
            let mime = sniff(&data).map_or("image/jpeg", |(mime, _)| mime);
            return image(mime, data, Some((&etag, cache)));
        }
    }

    let (mime, original) = {
        let path = state.database_path.clone();
        blocking(move || database::cover(&path, &id)).await?
    }
    .ok_or_else(not_found)?;
    let Some((size, path)) = thumb else {
        return image(&mime, original, Some((&etag, cache)));
    };
    match make_thumb(&original, &path, size).await {
        Ok(data) => {
            let mime = sniff(&data).map_or("image/jpeg", |(mime, _)| mime);
            image(mime, data, Some((&etag, cache)))
        }
        Err(message) => {
            eprintln!("ジャケットを縮小できないので、元の画像を返します: {message}");
            image(&mime, original, None)
        }
    }
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, ApiError> + Send + 'static,
) -> Result<T, ApiError> {
    tokio::task::spawn_blocking(work)
        .await
        .map_err(|e| ApiError::internal(format!("ジャケット取得が中断されました: {e}")))?
}

fn not_found() -> ApiError {
    ApiError::not_found("ジャケット画像が見つかりません")
}

fn build_error(error: axum::http::Error) -> ApiError {
    ApiError::internal(format!("ジャケット応答を作成できません: {error}"))
}

// stored が無い（縮小に失敗した）ときは、次に頼まれたらまた作れるように、覚えさせない
fn image(mime: &str, data: Vec<u8>, stored: Option<(&str, &str)>) -> Result<Response, ApiError> {
    let mut response = Response::builder()
        .header(header::CONTENT_TYPE, mime)
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff");
    response = match stored {
        Some((etag, cache)) => response.header(header::ETAG, etag).header(header::CACHE_CONTROL, cache),
        None => response.header(header::CACHE_CONTROL, "no-store"),
    };
    response.body(Body::from(data)).map_err(build_error)
}

fn thumb_path(database_path: &Path, hash: &str, size: u32) -> PathBuf {
    let key: String = hash.chars().filter(char::is_ascii_alphanumeric).collect();
    database_path
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .join("thumbs")
        .join(format!("{key}-{size}.jpg"))
}

/// 先頭の数バイトから画像の種類を見分ける。返すのは（MIME, ffmpeg の読み方）。
/// ffmpeg に中身を推測させると、画像を装った別の形式として読むことがあるので、読み方は必ずここで決める。
fn sniff(data: &[u8]) -> Option<(&'static str, &'static str)> {
    if data.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some(("image/jpeg", "jpeg_pipe"))
    } else if data.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some(("image/png", "png_pipe"))
    } else if data.starts_with(b"GIF8") {
        Some(("image/gif", "gif_pipe"))
    } else if data.starts_with(b"BM") {
        Some(("image/bmp", "bmp_pipe"))
    } else if data.len() > 12 && data.starts_with(b"RIFF") && &data[8..12] == b"WEBP" {
        Some(("image/webp", "webp_pipe"))
    } else {
        None
    }
}

/// 縮小版を作って置き、その中身を返す。縮小しても小さくならなければ、元の画像を置く。
async fn make_thumb(original: &[u8], path: &Path, size: u32) -> Result<Vec<u8>, String> {
    static PERMITS: OnceLock<Semaphore> = OnceLock::new();
    let (_, format) = sniff(original).ok_or("対応していない画像の形式です")?;
    let _permit = PERMITS
        .get_or_init(|| Semaphore::new(MAX_PARALLEL))
        .acquire()
        .await
        .map_err(|e| format!("順番待ちに失敗しました: {e}"))?;
    // 待っている間に、ほかの頼みで作られていれば、それを使う
    if let Ok(data) = tokio::fs::read(path).await {
        return Ok(data);
    }
    let dir = path.parent().ok_or("置き場所がありません")?;
    tokio::fs::create_dir_all(dir)
        .await
        .map_err(|e| format!("置き場所を作れません: {e}"))?;
    let work = tempfile::tempdir_in(dir).map_err(|e| format!("一時フォルダを作れません: {e}"))?;
    let (input, output) = (work.path().join("in"), work.path().join("out.jpg"));
    tokio::fs::write(&input, original)
        .await
        .map_err(|e| format!("一時ファイルに書けません: {e}"))?;

    let mut command = tokio::process::Command::new(transcode::ffmpeg_command());
    command.args(["-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-f", format, "-i"]);
    command.arg(&input);
    // 長い辺を size にそろえる（元より大きくはしない）
    command.args([
        "-vf",
        &format!("scale=w='min({size},iw)':h='min({size},ih)':force_original_aspect_ratio=decrease"),
        "-frames:v",
        "1",
        "-q:v",
        "4",
        "-f",
        "mjpeg",
    ]);
    command.arg(&output);
    command.kill_on_drop(true);
    let out = command.output().await.map_err(|e| format!("ffmpeg を起動できません: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_owned());
    }
    let resized = tokio::fs::read(&output)
        .await
        .map_err(|e| format!("縮小した画像を読めません: {e}"))?;
    let data = if resized.len() < original.len() {
        resized
    } else {
        original.to_vec()
    };
    // 別の名前に書いてから名前を変える（書きかけの画像を返さない）
    let ready = work.path().join("ready");
    tokio::fs::write(&ready, &data)
        .await
        .map_err(|e| format!("一時ファイルに書けません: {e}"))?;
    tokio::fs::rename(&ready, path)
        .await
        .map_err(|e| format!("縮小した画像を置けません: {e}"))?;
    Ok(data)
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::to_bytes;
    use axum::http::Request;
    use axum::http::HeaderValue;
    use std::sync::Arc;
    use tower::ServiceExt;

    // ジャケット付きの曲を 1 つ持つカタログと、その API
    fn library(cover: &[u8]) -> (tempfile::TempDir, axum::Router, String) {
        let temp = tempfile::tempdir().unwrap();
        let db = temp.path().join("catalog.sqlite");
        database::initialize(&db).unwrap();
        let hash = database::cover_hash(cover);
        database::open(&db).unwrap().execute("INSERT INTO covers(hash, data) VALUES (?1, ?2)", rusqlite::params![hash, cover]).unwrap();
        database::open(&db)
            .unwrap()
            .execute(
                "INSERT INTO tracks(id, source_path, duration_ms, format, file_size, cover_mime, cover_hash)
                 VALUES ('t1', 't1.mp3', 0, 'Mpeg', 1, 'image/png', ?1)",
                rusqlite::params![hash],
            )
            .unwrap();
        let app = crate::api::router(AppState {
            database_path: Arc::new(db),
            music: Arc::new(crate::music::MusicDir::open(&std::env::temp_dir()).unwrap()),
        });
        (temp, app, hash)
    }

    async fn get(app: &axum::Router, query: &str, if_none_match: Option<&str>) -> (StatusCode, HeaderMap, Vec<u8>) {
        let mut request = Request::get(format!("/api/v1/library/tracks/t1/cover{query}"));
        if let Some(value) = if_none_match {
            request = request.header(header::IF_NONE_MATCH, value);
        }
        let response = app.clone().oneshot(request.body(Body::empty()).unwrap()).await.unwrap();
        let (status, headers) = (response.status(), response.headers().clone());
        (status, headers, to_bytes(response.into_body(), usize::MAX).await.unwrap().to_vec())
    }

    const ORIGINAL: &[u8] = b"\x89PNG\r\n\x1a\nnot a real picture";

    #[tokio::test]
    async fn 指紋の合うurlは使い回してよく_合わなければ毎回確かめる() {
        let (_temp, app, hash) = library(ORIGINAL);
        let (status, headers, body) = get(&app, &format!("?v={hash}"), None).await;
        assert_eq!((status, body.as_slice()), (StatusCode::OK, ORIGINAL));
        assert_eq!(headers.get(header::CACHE_CONTROL), Some(&HeaderValue::from_static(KEEP_FOREVER)));
        for query in ["", "?v=0000000000000000"] {
            let (_, headers, _) = get(&app, query, None).await;
            assert_eq!(headers.get(header::CACHE_CONTROL), Some(&HeaderValue::from_static(CHECK_EVERY_TIME)), "{query}");
        }
        let etag = headers.get(header::ETAG).unwrap().to_str().unwrap();
        let (status, _, body) = get(&app, "", Some(etag)).await;
        assert_eq!((status, body.len()), (StatusCode::NOT_MODIFIED, 0));
    }

    #[tokio::test]
    async fn 決まった大きさ以外は断り_縮小できない画像は元のまま覚えさせずに返す() {
        let (_temp, app, hash) = library(ORIGINAL);
        assert_eq!(get(&app, "?size=161", None).await.0, StatusCode::BAD_REQUEST);
        // ffmpeg があってもなくても、この中身は画像として読めない
        let (status, headers, body) = get(&app, &format!("?size=160&v={hash}"), None).await;
        assert_eq!((status, body.as_slice()), (StatusCode::OK, ORIGINAL));
        assert_eq!(headers.get(header::CACHE_CONTROL), Some(&HeaderValue::from_static("no-store")));
        assert!(headers.get(header::ETAG).is_none());
    }

    #[tokio::test]
    async fn 本物のffmpegで長い辺をそろえて縮小し_置いたものを使い回す() {
        let ffmpeg = transcode::ffmpeg_command();
        let temp = tempfile::tempdir().unwrap();
        let source = temp.path().join("source.png");
        // ffmpeg が無いマシンでは確かめられないので飛ばす
        let made = std::process::Command::new(&ffmpeg)
            .args(["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=1200x800", "-frames:v", "1"])
            .arg(&source)
            .status();
        if !made.is_ok_and(|status| status.success()) {
            return;
        }
        let original = std::fs::read(&source).unwrap();
        let (dir, app, hash) = library(&original);
        let (status, headers, body) = get(&app, &format!("?size=480&v={hash}"), None).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(headers.get(header::CONTENT_TYPE), Some(&HeaderValue::from_static("image/jpeg")));
        assert!(body.len() < original.len());
        let stored = dir.path().join("thumbs").join(format!("{hash}-480.jpg"));
        assert_eq!(std::fs::read(&stored).unwrap(), body);
        let probe = std::process::Command::new(&ffmpeg).arg("-i").arg(&stored).output().unwrap();
        assert!(String::from_utf8_lossy(&probe.stderr).contains("480x320"));
    }
}
