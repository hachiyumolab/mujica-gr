//! 曲の解析結果（音量・拍・帯域ごとの強さ・盛り上がりの位置）の置き場所。
//!
//! 解析は端末（画面側）が行う。曲をまるごと読んで計算するので、細い回線では時間がかかる。
//! 一度どこかの端末で解析した結果をここに置き、ほかの端末や次の再生では、小さな結果だけを受け取って使う。
//!
//! - サーバーは中身を解釈しない。画面側が決めた形（JSON）のまま、曲ごとに 1 つ持つ。
//! - `?v=` は解析のやり方の番号。画面側が解析のやり方を変えたら番号を上げ、古い結果は使わない。
//! - 曲の音源が変わったら（中身の指紋が変わったら）、前の結果は返さない。

use axum::body::{Body, Bytes};
use axum::extract::{DefaultBodyLimit, Path as AxumPath, Query, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::Response;
use axum::routing::get;
use axum::Router;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;

use crate::{api::AppState, database, error::ApiError};

/// 解析結果の上限。15 分の曲で数百 KB なので、十分に余裕を持たせる。
const MAX_BYTES: usize = 4 * 1024 * 1024;

#[derive(Deserialize)]
pub struct AnalysisQuery {
    v: u32,
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route(
            "/api/v1/library/tracks/{id}/analysis",
            get(read_analysis).put(store_analysis),
        )
        .layer(DefaultBodyLimit::max(MAX_BYTES))
}

async fn read_analysis(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Query(query): Query<AnalysisQuery>,
    request_headers: HeaderMap,
) -> Result<Response, ApiError> {
    let path = state.database_path.clone();
    let found = blocking(move || {
        let connection = database::open(&path)?;
        load(&connection, &id, query.v)
    })
    .await?;
    let Some((stamp, data)) = found else {
        return Err(ApiError::not_found("この曲の解析結果はまだありません"));
    };
    // 同じ結果をもう持っている端末には、中身を送らない（細い回線でも確かめるだけで済む）
    let etag = format!("\"{stamp}-{}\"", query.v);
    let known = request_headers
        .get(header::IF_NONE_MATCH)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| value.split(',').any(|tag| tag.trim().trim_start_matches("W/") == etag));
    let response = Response::builder()
        .header(header::ETAG, &etag)
        .header(header::CACHE_CONTROL, "private, no-cache");
    let response = if known {
        response.status(StatusCode::NOT_MODIFIED).body(Body::empty())
    } else {
        response
            .header(header::CONTENT_TYPE, HeaderValue::from_static("application/json"))
            .body(Body::from(data))
    };
    response.map_err(|e| ApiError::internal(format!("解析結果の応答を作れません: {e}")))
}

async fn store_analysis(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Query(query): Query<AnalysisQuery>,
    body: Bytes,
) -> Result<StatusCode, ApiError> {
    if body.is_empty() || body.len() > MAX_BYTES {
        return Err(ApiError::bad_request("invalid_analysis", "解析結果の大きさが正しくありません"));
    }
    // 中身は解釈しないが、JSON でないものは置かない（読む側が壊れたデータを受け取らないように）
    if serde_json::from_slice::<serde::de::IgnoredAny>(&body).is_err() {
        return Err(ApiError::bad_request("invalid_analysis", "解析結果は JSON で送ってください"));
    }
    let path = state.database_path.clone();
    let stored = blocking(move || {
        let connection = database::open(&path)?;
        save(&connection, &id, query.v, &body)
    })
    .await?;
    if stored {
        Ok(StatusCode::NO_CONTENT)
    } else {
        Err(ApiError::not_found("ライブラリに登録された曲が見つかりません"))
    }
}

/// 曲の音源の目印。中身の指紋があればそれを、まだ無ければ曲 ID を使う（音声の変換の控えと同じ考え方）。
fn stamp_of(connection: &Connection, id: &str) -> Result<Option<String>, ApiError> {
    connection
        .query_row(
            "SELECT COALESCE(content_hash, 'id:' || id) FROM tracks WHERE id = ?1",
            [id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| ApiError::internal(format!("曲を確かめられません: {e}")))
}

/// 今の音源・同じ解析のやり方で作った結果だけを返す。返すのは（目印, 中身）。
fn load(connection: &Connection, id: &str, version: u32) -> Result<Option<(String, Vec<u8>)>, ApiError> {
    let Some(stamp) = stamp_of(connection, id)? else {
        return Ok(None);
    };
    let data: Option<Vec<u8>> = connection
        .query_row(
            "SELECT data FROM track_analysis WHERE track_id = ?1 AND stamp = ?2 AND version = ?3",
            params![id, stamp, version],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| ApiError::internal(format!("解析結果を読めません: {e}")))?;
    Ok(data.map(|data| (stamp, data)))
}

/// 結果を置く（前の結果は置き換える）。曲が無ければ false。
fn save(connection: &Connection, id: &str, version: u32, data: &[u8]) -> Result<bool, ApiError> {
    let Some(stamp) = stamp_of(connection, id)? else {
        return Ok(false);
    };
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as i64)
        .unwrap_or(0);
    connection
        .execute(
            "INSERT INTO track_analysis(track_id, stamp, version, data, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(track_id) DO UPDATE SET stamp = ?2, version = ?3, data = ?4, updated_at = ?5",
            params![id, stamp, version, data, now],
        )
        .map_err(|e| ApiError::internal(format!("解析結果を保存できません: {e}")))?;
    Ok(true)
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, ApiError> + Send + 'static,
) -> Result<T, ApiError> {
    tokio::task::spawn_blocking(work)
        .await
        .map_err(|e| ApiError::internal(format!("解析結果の処理が中断されました: {e}")))?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn db() -> (tempfile::TempDir, Connection) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("catalog.sqlite");
        database::initialize(&path).unwrap();
        let connection = database::open(&path).unwrap();
        connection
            .execute(
                "INSERT INTO tracks(id, source_path, duration_ms, format, file_size) VALUES ('a', 'music/a.flac', 1000, 'flac', 10)",
                [],
            )
            .unwrap();
        (dir, connection)
    }

    #[test]
    fn 置いた解析結果を同じやり方の番号で読める() {
        let (_dir, c) = db();
        assert!(save(&c, "a", 1, br#"{"x":1}"#).unwrap());
        let (stamp, data) = load(&c, "a", 1).unwrap().unwrap();
        assert_eq!(stamp, "id:a");
        assert_eq!(data, br#"{"x":1}"#);
    }

    #[test]
    fn 解析のやり方の番号が違う結果は返さない() {
        let (_dir, c) = db();
        save(&c, "a", 1, b"{}").unwrap();
        assert!(load(&c, "a", 2).unwrap().is_none());
    }

    #[test]
    fn 音源が変わったら前の結果は返さない() {
        let (_dir, c) = db();
        save(&c, "a", 1, b"{}").unwrap();
        c.execute("UPDATE tracks SET content_hash = 'new' WHERE id = 'a'", []).unwrap();
        assert!(load(&c, "a", 1).unwrap().is_none());
        // 新しい音源で置き直せば、また読める
        save(&c, "a", 1, br#"{"y":2}"#).unwrap();
        assert_eq!(load(&c, "a", 1).unwrap().unwrap(), ("new".to_string(), br#"{"y":2}"#.to_vec()));
    }

    #[test]
    fn 登録されていない曲には置かない() {
        let (_dir, c) = db();
        assert!(!save(&c, "missing", 1, b"{}").unwrap());
        assert!(load(&c, "missing", 1).unwrap().is_none());
    }
}
