use axum::{
    extract::{Path, State},
    http::StatusCode,
    routing::{get, put},
    Json, Router,
};
use rusqlite::{params, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};

use crate::{api::AppState, database, error::ApiError};

#[derive(Serialize)]
struct Playlist {
    id: String,
    name: String,
    created_at: String,
    updated_at: String,
    track_ids: Vec<String>,
}

#[derive(Deserialize)]
struct NameRequest {
    name: String,
}

#[derive(Deserialize)]
struct TracksRequest {
    track_ids: Vec<String>,
    expected_track_ids: Option<Vec<String>>,
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/v1/playlists", get(list).post(create))
        .route(
            "/api/v1/playlists/{id}",
            get(read).patch(rename).delete(remove),
        )
        .route("/api/v1/playlists/{id}/tracks", put(replace_tracks))
}

fn db_error(e: rusqlite::Error) -> ApiError {
    ApiError::internal(format!("プレイリストを操作できません: {e}"))
}

fn playlist(conn: &rusqlite::Connection, id: &str) -> Result<Playlist, ApiError> {
    let mut result = conn
        .query_row(
            "SELECT id, name, created_at, updated_at FROM playlists WHERE id = ?1",
            [id],
            |row| {
                Ok(Playlist {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    created_at: row.get(2)?,
                    updated_at: row.get(3)?,
                    track_ids: Vec::new(),
                })
            },
        )
        .optional()
        .map_err(db_error)?
        .ok_or_else(|| ApiError::not_found("プレイリストが見つかりません"))?;
    let mut statement = conn
        .prepare("SELECT track_id FROM playlist_entries WHERE playlist_id = ?1 ORDER BY position")
        .map_err(db_error)?;
    result.track_ids = statement
        .query_map([id], |row| row.get(0))
        .map_err(db_error)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(db_error)?;
    Ok(result)
}

fn validate_name(name: String) -> Result<String, ApiError> {
    let name = name.trim().to_owned();
    if name.is_empty() || name.chars().count() > 200 {
        return Err(ApiError::bad_request(
            "invalid_playlist_name",
            "名前は1〜200文字で指定してください",
        ));
    }
    Ok(name)
}

async fn list(State(state): State<AppState>) -> Result<Json<Vec<Playlist>>, ApiError> {
    let path = state.database_path.clone();
    let items = tokio::task::spawn_blocking(move || {
        let conn = database::open(&path)?;
        let mut statement = conn
            .prepare("SELECT id FROM playlists ORDER BY created_at, id")
            .map_err(db_error)?;
        let ids = statement
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(db_error)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(db_error)?;
        ids.iter()
            .map(|id| playlist(&conn, id))
            .collect::<Result<Vec<_>, _>>()
    })
    .await
    .map_err(|e| ApiError::internal(format!("プレイリスト一覧の処理が中断されました: {e}")))??;
    Ok(Json(items))
}

async fn create(
    State(state): State<AppState>,
    Json(request): Json<NameRequest>,
) -> Result<(StatusCode, Json<Playlist>), ApiError> {
    let name = validate_name(request.name)?;
    let path = state.database_path.clone();
    let item = tokio::task::spawn_blocking(move || {
        let conn = database::open(&path)?;
        let id = uuid::Uuid::new_v4().to_string();
        conn.execute(
            "INSERT INTO playlists(id, name) VALUES (?1, ?2)",
            params![id, name],
        )
        .map_err(db_error)?;
        playlist(&conn, &id)
    })
    .await
    .map_err(|e| ApiError::internal(format!("プレイリスト作成が中断されました: {e}")))??;
    Ok((StatusCode::CREATED, Json(item)))
}

async fn read(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<Playlist>, ApiError> {
    let path = state.database_path.clone();
    let item = tokio::task::spawn_blocking(move || playlist(&database::open(&path)?, &id))
        .await
        .map_err(|e| ApiError::internal(format!("プレイリスト取得が中断されました: {e}")))??;
    Ok(Json(item))
}

async fn rename(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(request): Json<NameRequest>,
) -> Result<Json<Playlist>, ApiError> {
    let name = validate_name(request.name)?;
    let path = state.database_path.clone();
    let item = tokio::task::spawn_blocking(move || {
        let conn = database::open(&path)?;
        let changed = conn
            .execute(
                "UPDATE playlists SET name = ?1, updated_at = CURRENT_TIMESTAMP WHERE id = ?2",
                params![name, id],
            )
            .map_err(db_error)?;
        if changed == 0 {
            return Err(ApiError::not_found("プレイリストが見つかりません"));
        }
        playlist(&conn, &id)
    })
    .await
    .map_err(|e| ApiError::internal(format!("名前の更新が中断されました: {e}")))??;
    Ok(Json(item))
}

async fn remove(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<StatusCode, ApiError> {
    let path = state.database_path.clone();
    let changed = tokio::task::spawn_blocking(move || {
        database::open(&path)?
            .execute("DELETE FROM playlists WHERE id = ?1", [id])
            .map_err(db_error)
    })
    .await
    .map_err(|e| ApiError::internal(format!("プレイリスト削除が中断されました: {e}")))??;
    if changed == 0 {
        return Err(ApiError::not_found("プレイリストが見つかりません"));
    }
    Ok(StatusCode::NO_CONTENT)
}

async fn replace_tracks(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(request): Json<TracksRequest>,
) -> Result<Json<Playlist>, ApiError> {
    if request.track_ids.len() > 10_000 {
        return Err(ApiError::bad_request(
            "playlist_too_large",
            "曲は1万件まで指定できます",
        ));
    }
    let path = state.database_path.clone();
    let item = tokio::task::spawn_blocking(move || {
        let mut conn = database::open(&path)?;
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate).map_err(db_error)?;
        let current = playlist(&tx, &id)?;
        // 読み取りと書き込みを同じトランザクションで行い、別端末の編集を保護する。
        if request.expected_track_ids.as_ref().is_some_and(|ids| ids != &current.track_ids) {
            return Err(ApiError::new(StatusCode::CONFLICT, "playlist_changed",
                "ほかの端末で曲順が変更されました。最新のプレイリストを確認してください。"));
        }
        for track_id in &request.track_ids {
            let exists: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM tracks WHERE id = ?1)", [track_id], |row| row.get(0)).map_err(db_error)?;
            if !exists {
                return Err(ApiError::bad_request("track_not_found", format!("曲が見つかりません: {track_id}")));
            }
        }
        tx.execute("DELETE FROM playlist_entries WHERE playlist_id = ?1", [&id]).map_err(db_error)?;
        {
            let mut insert = tx.prepare("INSERT INTO playlist_entries(playlist_id, position, track_id) VALUES (?1, ?2, ?3)").map_err(db_error)?;
            for (position, track_id) in request.track_ids.iter().enumerate() {
                insert.execute(params![id, position as i64, track_id]).map_err(db_error)?;
            }
        }
        tx.execute("UPDATE playlists SET updated_at = CURRENT_TIMESTAMP WHERE id = ?1", [&id]).map_err(db_error)?;
        let item = playlist(&tx, &id)?;
        tx.commit().map_err(db_error)?;
        Ok(item)
    }).await.map_err(|e| ApiError::internal(format!("曲順の更新が中断されました: {e}")))??;
    Ok(Json(item))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    #[tokio::test]
    async fn playlist_updates_are_atomic_and_track_deletion_removes_entries() {
        let dir = tempfile::tempdir().unwrap();
        let db_path = dir.path().join("catalog.sqlite");
        database::initialize(&db_path).unwrap();
        let conn = database::open(&db_path).unwrap();
        conn.execute(
            "INSERT INTO tracks(id, source_path, duration_ms, format, file_size) VALUES ('one', 'one.wav', 0, 'Wav', 1)",
            [],
        ).unwrap();
        drop(conn);
        let state = AppState {
            database_path: Arc::new(db_path.clone()),
            qi_drive_url: Arc::from("http://127.0.0.1:9"),
            http: reqwest::Client::new(),
        };
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            axum::serve(listener, crate::api::router(state))
                .await
                .unwrap();
        });
        let client = reqwest::Client::new();
        let base = format!("http://{address}/api/v1/playlists");
        let response = client
            .post(&base)
            .header("content-type", "application/json")
            .body(r#"{"name":"好きな曲"}"#)
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::CREATED);
        let conn = database::open(&db_path).unwrap();
        let id: String = conn
            .query_row("SELECT id FROM playlists", [], |row| row.get(0))
            .unwrap();
        let url = format!("{base}/{id}/tracks");
        let response = client
            .put(&url)
            .header("content-type", "application/json")
            .body(r#"{"track_ids":["one","one"]}"#)
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        // 古い空のリストを見ていた別端末からの保存は、直前の2曲を消さない。
        let response = client
            .put(&url)
            .header("content-type", "application/json")
            .body(r#"{"expected_track_ids":[],"track_ids":[]}"#)
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::CONFLICT);
        let response = client
            .put(&url)
            .header("content-type", "application/json")
            .body(r#"{"expected_track_ids":["one","one"],"track_ids":["one","one"]}"#)
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let response = client
            .put(&url)
            .header("content-type", "application/json")
            .body(r#"{"track_ids":["one","missing"]}"#)
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
        let history_url = format!("http://{address}/api/v1/history");
        let response = client
            .post(&history_url)
            .header("content-type", "application/json")
            .body(r#"{"track_id":"one"}"#)
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::CREATED);
        let response = client
            .post(&history_url)
            .header("content-type", "application/json")
            .body(r#"{"track_id":"missing"}"#)
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
        let response = client.get(&history_url).send().await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        assert!(response
            .text()
            .await
            .unwrap()
            .contains("\"track_id\":\"one\""));
        let count: i64 = conn
            .query_row("SELECT count(*) FROM playlist_entries", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(count, 2);
        database::delete(&db_path, "one").unwrap();
        let count: i64 = conn
            .query_row("SELECT count(*) FROM playlist_entries", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(count, 0);
        let count: i64 = conn
            .query_row("SELECT count(*) FROM playback_history", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(count, 0);
        server.abort();
    }
}
