use axum::{
    extract::{Path, State},
    http::StatusCode,
    routing::{get, put},
    Json, Router,
};
use rusqlite::{params, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};

use crate::{api::AppState, database, error::ApiError};

// 残す古い版の数（端末側の playlist_backups と同じ 10 件）
const KEEP_VERSIONS: i64 = 10;

#[derive(Serialize)]
struct Playlist {
    id: String,
    name: String,
    created_at: String,
    updated_at: String,
    track_ids: Vec<String>,
}

// 上書きする前の、プレイリストの古い版（新しいものから並ぶ）
#[derive(Serialize)]
struct PlaylistVersion {
    id: i64,
    name: String,
    track_ids: Vec<String>,
    saved_at: String,
}

#[derive(Deserialize)]
struct NameRequest {
    name: String,
}

// プレイリストの並び順（上から順に並べた ID）
#[derive(Deserialize)]
struct OrderRequest {
    ids: Vec<String>,
}

#[derive(Deserialize)]
struct TracksRequest {
    track_ids: Vec<String>,
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/v1/playlists", get(list).post(create))
        .route("/api/v1/playlists/order", put(reorder))
        .route(
            "/api/v1/playlists/{id}",
            get(read).patch(rename).delete(remove),
        )
        .route("/api/v1/playlists/{id}/tracks", put(replace_tracks))
        .route("/api/v1/playlists/{id}/versions", get(versions))
}

fn db_error(e: rusqlite::Error) -> ApiError {
    ApiError::internal(format!("プレイリストを操作できません: {e}"))
}

// 上書きする前の版（名前と曲順）を残し、古いものは KEEP_VERSIONS 件だけ残す。呼ぶ側のトランザクションの中で使う
fn save_version(conn: &rusqlite::Connection, before: &Playlist) -> Result<(), ApiError> {
    let track_ids = serde_json::to_string(&before.track_ids)
        .map_err(|e| ApiError::internal(format!("プレイリストの版を保存できません: {e}")))?;
    conn.execute(
        "INSERT INTO playlist_versions(playlist_id, name, track_ids) VALUES (?1, ?2, ?3)",
        params![before.id, before.name, track_ids],
    )
    .map_err(db_error)?;
    conn.execute(
        "DELETE FROM playlist_versions WHERE playlist_id = ?1 AND id NOT IN (
             SELECT id FROM playlist_versions WHERE playlist_id = ?1 ORDER BY id DESC LIMIT ?2
         )",
        params![before.id, KEEP_VERSIONS],
    )
    .map_err(db_error)?;
    Ok(())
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
            .prepare("SELECT id FROM playlists ORDER BY sort_order, created_at, id")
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
            "INSERT INTO playlists(id, name, sort_order) VALUES (?1, ?2, COALESCE((SELECT MAX(sort_order) FROM playlists), -1) + 1)", // 並びの最後に入れる
            params![id, name],
        )
        .map_err(db_error)?;
        playlist(&conn, &id)
    })
    .await
    .map_err(|e| ApiError::internal(format!("プレイリスト作成が中断されました: {e}")))??;
    Ok((StatusCode::CREATED, Json(item)))
}

// プレイリストの並び順を変える。ids は上から順に並べた ID。
// 一覧に無いプレイリスト（並べ替えの途中で、ほかの端末が作ったもの）は、今の順のまま最後に付ける
async fn reorder(
    State(state): State<AppState>,
    Json(request): Json<OrderRequest>,
) -> Result<StatusCode, ApiError> {
    let path = state.database_path.clone();
    tokio::task::spawn_blocking(move || {
        let mut conn = database::open(&path)?;
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate).map_err(db_error)?;
        let existing: Vec<String> = {
            let mut statement = tx
                .prepare("SELECT id FROM playlists ORDER BY sort_order, created_at, id")
                .map_err(db_error)?;
            let rows = statement.query_map([], |row| row.get::<_, String>(0)).map_err(db_error)?;
            rows.collect::<Result<Vec<_>, _>>().map_err(db_error)?
        };
        let mut seen = std::collections::HashSet::new();
        for id in &request.ids {
            if !existing.contains(id) {
                return Err(ApiError::bad_request("playlist_not_found", format!("プレイリストが見つかりません: {id}")));
            }
            if !seen.insert(id.as_str()) {
                return Err(ApiError::bad_request("duplicate_playlist", format!("同じプレイリストが重なっています: {id}")));
            }
        }
        let rest = existing.iter().filter(|id| !seen.contains(id.as_str()));
        for (position, id) in request.ids.iter().chain(rest).enumerate() {
            tx.execute("UPDATE playlists SET sort_order = ?1 WHERE id = ?2", params![position as i64, id]).map_err(db_error)?;
        }
        tx.commit().map_err(db_error)?;
        Ok(StatusCode::NO_CONTENT)
    })
    .await
    .map_err(|e| ApiError::internal(format!("並び順の更新が中断されました: {e}")))?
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
        let mut conn = database::open(&path)?;
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate).map_err(db_error)?;
        let before = playlist(&tx, &id)?;
        // 名前が変わるときだけ、変える前の版を残す
        if before.name != name {
            save_version(&tx, &before)?;
        }
        tx.execute(
            "UPDATE playlists SET name = ?1, updated_at = CURRENT_TIMESTAMP WHERE id = ?2",
            params![name, id],
        )
        .map_err(db_error)?;
        let item = playlist(&tx, &id)?;
        tx.commit().map_err(db_error)?;
        Ok(item)
    })
    .await
    .map_err(|e| ApiError::internal(format!("名前の更新が中断されました: {e}")))??;
    Ok(Json(item))
}

// 残っている古い版を、新しいものから返す
async fn versions(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<Vec<PlaylistVersion>>, ApiError> {
    let path = state.database_path.clone();
    let items = tokio::task::spawn_blocking(move || {
        let conn = database::open(&path)?;
        // 無いプレイリストなら 404
        playlist(&conn, &id)?;
        let mut statement = conn
            .prepare("SELECT id, name, track_ids, saved_at FROM playlist_versions WHERE playlist_id = ?1 ORDER BY id DESC")
            .map_err(db_error)?;
        let rows = statement
            .query_map([&id], |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                ))
            })
            .map_err(db_error)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(db_error)?;
        rows.into_iter()
            .map(|(id, name, raw, saved_at)| {
                let track_ids = serde_json::from_str(&raw)
                    .map_err(|e| ApiError::internal(format!("プレイリストの版を読めません: {e}")))?;
                Ok(PlaylistVersion { id, name, track_ids, saved_at })
            })
            .collect::<Result<Vec<_>, ApiError>>()
    })
    .await
    .map_err(|e| ApiError::internal(format!("プレイリストの版の取得が中断されました: {e}")))??;
    Ok(Json(items))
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
        let before = playlist(&tx, &id)?;
        for track_id in &request.track_ids {
            let exists: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM tracks WHERE id = ?1)", [track_id], |row| row.get(0)).map_err(db_error)?;
            if !exists {
                return Err(ApiError::bad_request("track_not_found", format!("曲が見つかりません: {track_id}")));
            }
        }
        // 曲順が変わるときだけ、変える前の版を残す（同じ内容の送信では残さない）
        if before.track_ids != request.track_ids {
            save_version(&tx, &before)?;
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

    #[tokio::test]
    async fn changed_playlists_keep_previous_versions_up_to_ten() {
        let dir = tempfile::tempdir().unwrap();
        let db_path = dir.path().join("catalog.sqlite");
        database::initialize(&db_path).unwrap();
        let conn = database::open(&db_path).unwrap();
        conn.execute(
            "INSERT INTO tracks(id, source_path, duration_ms, format, file_size) VALUES ('one', 'one.wav', 0, 'Wav', 1)",
            [],
        ).unwrap();
        conn.execute(
            "INSERT INTO tracks(id, source_path, duration_ms, format, file_size) VALUES ('two', 'two.wav', 0, 'Wav', 1)",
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
            axum::serve(listener, crate::api::router(state)).await.unwrap();
        });
        let client = reqwest::Client::new();
        let base = format!("http://{address}/api/v1/playlists");
        let created: serde_json::Value = serde_json::from_str(
            &client
                .post(&base)
                .header("content-type", "application/json")
                .body(r#"{"name":"最初"}"#)
                .send()
                .await
                .unwrap()
                .text()
                .await
                .unwrap(),
        )
        .unwrap();
        let id = created["id"].as_str().unwrap().to_owned();
        let url = format!("{base}/{id}");
        let versions_url = format!("{url}/versions");
        let count = || async {
            let text = client.get(&versions_url).send().await.unwrap().text().await.unwrap();
            serde_json::from_str::<serde_json::Value>(&text).unwrap()
        };
        let rename = |name: &'static str| {
            let client = client.clone();
            let url = url.clone();
            async move {
                client
                    .patch(&url)
                    .header("content-type", "application/json")
                    .body(format!(r#"{{"name":"{name}"}}"#))
                    .send()
                    .await
                    .unwrap()
                    .status()
            }
        };
        let put_tracks = |body: &'static str| {
            let client = client.clone();
            let url = format!("{url}/tracks");
            async move {
                client
                    .put(&url)
                    .header("content-type", "application/json")
                    .body(body)
                    .send()
                    .await
                    .unwrap()
                    .status()
            }
        };

        // 名前が変わったら、変える前の名前を残す
        assert_eq!(rename("二番目").await, StatusCode::OK);
        let versions = count().await;
        assert_eq!(versions.as_array().unwrap().len(), 1);
        assert_eq!(versions[0]["name"], "最初");
        // 同じ名前への変更は、版を増やさない
        assert_eq!(rename("二番目").await, StatusCode::OK);
        assert_eq!(count().await.as_array().unwrap().len(), 1);
        // 曲順が変わったら、変える前の曲順を残す。同じ内容の送信では増やさない
        assert_eq!(put_tracks(r#"{"track_ids":["one"]}"#).await, StatusCode::OK);
        assert_eq!(put_tracks(r#"{"track_ids":["one"]}"#).await, StatusCode::OK);
        let versions = count().await;
        assert_eq!(versions.as_array().unwrap().len(), 2);
        assert_eq!(versions[0]["track_ids"], serde_json::json!([]));
        assert_eq!(put_tracks(r#"{"track_ids":["two","one"]}"#).await, StatusCode::OK);
        let versions = count().await;
        assert_eq!(versions.as_array().unwrap().len(), 3);
        assert_eq!(versions[0]["track_ids"], serde_json::json!(["one"]));
        // 変更を重ねても残すのは 10 件まで（新しいものから）
        for i in 0..12 {
            let body = if i % 2 == 0 { r#"{"track_ids":[]}"# } else { r#"{"track_ids":["one"]}"# };
            assert_eq!(put_tracks(body).await, StatusCode::OK);
        }
        let versions = count().await;
        assert_eq!(versions.as_array().unwrap().len(), 10);
        // 無いプレイリストの版は 404
        let missing = client
            .get(format!("{base}/missing/versions"))
            .send()
            .await
            .unwrap();
        assert_eq!(missing.status(), StatusCode::NOT_FOUND);
        server.abort();
    }

    // 起動した本物の HTTP サーバー（一時的な DB）に対して、並び順の API を確かめる
    #[tokio::test]
    async fn playlists_can_be_reordered_and_new_ones_go_last() {
        let dir = tempfile::tempdir().unwrap();
        let db_path = dir.path().join("catalog.sqlite");
        database::initialize(&db_path).unwrap();
        let state = AppState {
            database_path: Arc::new(db_path.clone()),
            qi_drive_url: Arc::from("http://127.0.0.1:9"),
            http: reqwest::Client::new(),
        };
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            axum::serve(listener, crate::api::router(state)).await.unwrap();
        });
        let client = reqwest::Client::new();
        let base = format!("http://{address}/api/v1/playlists");

        let mut ids = Vec::new();
        for name in ["朝", "昼", "夜"] {
            let body = serde_json::json!({ "name": name }).to_string();
            let created: serde_json::Value = client.post(&base).header("content-type", "application/json").body(body).send().await.unwrap().text().await.map(|text| serde_json::from_str(&text).unwrap()).unwrap();
            ids.push(created["id"].as_str().unwrap().to_owned());
        }
        let names = |client: reqwest::Client, base: String| async move {
            let list: Vec<serde_json::Value> = client.get(&base).send().await.unwrap().text().await.map(|text| serde_json::from_str(&text).unwrap()).unwrap();
            list.iter().map(|p| p["name"].as_str().unwrap().to_owned()).collect::<Vec<_>>()
        };
        // 作った順に並ぶ
        assert_eq!(names(client.clone(), base.clone()).await, ["朝", "昼", "夜"]);

        // 逆順に並べ替える
        let order = |ids: Vec<&str>| serde_json::json!({ "ids": ids }).to_string();
        let put = |body: String| client.put(format!("{base}/order")).header("content-type", "application/json").body(body).send();
        let response = put(order(vec![&ids[2], &ids[1], &ids[0]])).await.unwrap();
        assert_eq!(response.status(), StatusCode::NO_CONTENT);
        assert_eq!(names(client.clone(), base.clone()).await, ["夜", "昼", "朝"]);

        // 一部だけ指定すると、残りは今の順のまま最後に付く
        assert_eq!(put(order(vec![&ids[0]])).await.unwrap().status(), StatusCode::NO_CONTENT);
        assert_eq!(names(client.clone(), base.clone()).await, ["朝", "夜", "昼"]);

        // 新しく作ったものは、いちばん最後に入る
        let created: serde_json::Value = client.post(&base).header("content-type", "application/json").body(r#"{"name":"新規"}"#).send().await.unwrap().text().await.map(|text| serde_json::from_str(&text).unwrap()).unwrap();
        assert_eq!(names(client.clone(), base.clone()).await, ["朝", "夜", "昼", "新規"]);
        let _ = created;

        // 間違った指定は、並びを変えずに断る
        assert_eq!(put(order(vec!["no-such-id"])).await.unwrap().status(), StatusCode::BAD_REQUEST);
        assert_eq!(put(order(vec![&ids[0], &ids[0]])).await.unwrap().status(), StatusCode::BAD_REQUEST);
        assert_eq!(names(client.clone(), base.clone()).await, ["朝", "夜", "昼", "新規"]);
        server.abort();
    }
}
