// 端末からの音声のアップロード（F18）。
// 送られた音声を Qi Drive に書き込み（同じ名前があれば名前を変える）、そのまま曲としてカタログに登録する。
// 音声の本体は Qi Drive に置く。Mujica は中継して登録するだけ。

use axum::body::Body;
use axum::extract::{Query, State};
use axum::http::StatusCode;
use axum::Json;
use serde::Deserialize;

use crate::api::{import_source_path, normalize_source_path, AppState};
use crate::database;
use crate::error::ApiError;
use crate::models::Track;

// 1 回のアップロードの上限（これを超える音声は受け付けない）
const MAX_UPLOAD_BYTES: usize = 512 * 1024 * 1024;

#[derive(Deserialize)]
pub(crate) struct UploadQuery {
    // 送り先のフォルダ（保存ルートからの相対パス。空ならルート）
    #[serde(default)]
    folder: String,
    // 保存するファイル名（フォルダの中の名前。`/` を含まない）
    name: String,
}

// 送り先を確かめる。戻り値は（フォルダ, ファイル名）。
// フォルダは Qi Drive と同じ規則で正規化し、ファイル名は 1 つの名前だけを受け付ける。
pub(crate) fn checked_destination(folder: &str, name: &str) -> Result<(String, String), ApiError> {
    let folder = folder.trim_matches('/');
    let folder = if folder.is_empty() {
        String::new()
    } else {
        normalize_source_path(folder)?
    };
    let bad_name = name.trim().is_empty()
        || name.contains('/')
        || name.contains('\\')
        || name.contains('\0')
        || name == "."
        || name == "..";
    if bad_name {
        return Err(ApiError::bad_request(
            "invalid_upload_name",
            "ファイル名が正しくありません（フォルダの区切りや「.」「..」は使えません）",
        ));
    }
    Ok((folder, name.to_string()))
}

// フォルダとファイル名から、保存先の相対パスを作る（ルートなら名前だけ）。
pub(crate) fn joined_path(folder: &str, name: &str) -> String {
    if folder.is_empty() {
        name.to_string()
    } else {
        format!("{folder}/{name}")
    }
}

// Qi Drive に音声を書き込む。同じ名前があれば Qi Drive が名前を変えて保存し、その最終的な名前を返す。
// 送信の途中で止まったら、Qi Drive 側は一時ファイルを消す（Qi Drive の仕様）。
pub(crate) async fn store_in_qi_drive(
    state: &AppState,
    path: &str,
    body: Body,
) -> Result<String, ApiError> {
    let url = format!(
        "{}/api/v1/content",
        state.qi_drive_url.trim_end_matches('/')
    );
    let response = state
        .http
        .put(url)
        .query(&[("path", path), ("conflict", "rename")])
        .body(reqwest::Body::wrap_stream(body.into_data_stream()))
        .send()
        .await
        .map_err(|e| {
            ApiError::bad_gateway(
                "qi_drive_unreachable",
                format!("Qi Drive に接続できません: {e}"),
            )
        })?;

    let status = response.status();
    if !status.is_success() {
        // エラーの本文は JSON（{error:{code,message}}）。読めなければ空として扱う
        let text = response.text().await.unwrap_or_default();
        let body: serde_json::Value = serde_json::from_str(&text).unwrap_or(serde_json::Value::Null);
        let message = body
            .pointer("/error/message")
            .and_then(|v| v.as_str())
            .unwrap_or("Qi Drive への書き込みに失敗しました");
        return Err(ApiError::bad_gateway(
            "qi_drive_upload_failed",
            format!("{message}（HTTP {status}）"),
        ));
    }

    #[derive(Deserialize)]
    struct Saved {
        name: String,
    }
    let text = response.text().await.map_err(|e| {
        ApiError::bad_gateway(
            "qi_drive_upload_invalid",
            format!("Qi Drive の応答を読めません: {e}"),
        )
    })?;
    let saved: Saved = serde_json::from_str(&text).map_err(|e| {
        ApiError::bad_gateway(
            "qi_drive_upload_invalid",
            format!("Qi Drive の応答を読めません: {e}"),
        )
    })?;
    Ok(saved.name)
}

// 端末から届いた音声を保存し、カタログに登録する（`PUT /api/v1/library/upload?folder=&name=`）。
// 応答は登録された曲。同じ名前があれば、保存名（名前が変わったもの）で登録する。
pub(crate) async fn upload_track(
    State(state): State<AppState>,
    Query(query): Query<UploadQuery>,
    body: Body,
) -> Result<(StatusCode, Json<Track>), ApiError> {
    let (folder, name) = checked_destination(&query.folder, &query.name)?;
    let requested = joined_path(&folder, &name);

    // 先に中身を読み、同じ内容（ハッシュ）の曲がもうあれば、保存せずにその曲を返す（同じ曲を二つ作らない）
    let bytes = axum::body::to_bytes(body, MAX_UPLOAD_BYTES)
        .await
        .map_err(|e| ApiError::bad_request("upload_unreadable", format!("音声を受け取れません: {e}")))?;
    let content_hash = {
        use sha2::Digest;
        let mut hasher = sha2::Sha256::new();
        hasher.update(&bytes);
        crate::api::hex_digest(hasher)
    };
    let db = state.database_path.clone();
    let lookup = content_hash.clone();
    let existing = tokio::task::spawn_blocking(move || database::find_by_content_hash(&db, &lookup))
        .await
        .map_err(|e| ApiError::internal(format!("重複の確認が中断されました: {e}")))??;
    if let Some(track) = existing.into_iter().next() {
        return Ok((StatusCode::OK, Json(track)));
    }

    let saved_name = store_in_qi_drive(&state, &requested, Body::from(bytes)).await?;
    let saved_path = joined_path(&folder, &saved_name);
    let track = import_source_path(state, saved_path, None).await?;
    Ok((StatusCode::CREATED, Json(track)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::routing::put;
    use axum::Router;

    #[test]
    fn destination_accepts_root_and_nested_folders() {
        assert_eq!(
            checked_destination("", "a.flac").unwrap(),
            (String::new(), "a.flac".to_string())
        );
        assert_eq!(
            checked_destination("/音楽/夏/", "海.flac").unwrap(),
            ("音楽/夏".to_string(), "海.flac".to_string())
        );
    }

    #[test]
    fn destination_rejects_bad_names_and_bad_folders() {
        for name in ["", "  ", "a/b.flac", "..", ".", "a\\b.flac", "x\0y"] {
            assert!(checked_destination("", name).is_err(), "{name:?}");
        }
        assert!(checked_destination("a//b", "x.flac").is_err());
        assert!(checked_destination("a/../b", "x.flac").is_err());
    }

    #[test]
    fn joined_path_uses_the_folder_only_when_present() {
        assert_eq!(joined_path("", "a.flac"), "a.flac");
        assert_eq!(joined_path("音楽/夏", "海.flac"), "音楽/夏/海.flac");
    }

    // Qi Drive の書き込みを模す。`/api/v1/content` に PUT されたら、名前を変えた保存名を返す。
    async fn spawn_qi_drive(status: u16) -> (String, tokio::task::JoinHandle<()>) {
        let app = Router::new().route(
            "/api/v1/content",
            put(move || async move {
                if status == 201 {
                    (
                        StatusCode::CREATED,
                        Json(serde_json::json!({"name": "海 (1).flac", "kind": "file", "size": 3, "modified": null})),
                    )
                } else {
                    (
                        StatusCode::from_u16(status).unwrap(),
                        Json(serde_json::json!({"error": {"code": "invalid_path", "message": "書けません"}})),
                    )
                }
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let task = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        (format!("http://{address}"), task)
    }

    fn state_for(qi_drive_url: String) -> AppState {
        AppState {
            database_path: std::sync::Arc::new(std::path::PathBuf::from("unused.sqlite")),
            qi_drive_url: std::sync::Arc::from(qi_drive_url),
            http: reqwest::Client::new(),
        }
    }

    // 無音の WAV（8kHz・8bit・モノラル）。タグ読み取りが通る最小の音声として使う。
    fn silent_wav(seconds: u32) -> Vec<u8> {
        let frames = 8000 * seconds;
        let mut bytes = Vec::with_capacity(44 + frames as usize);
        bytes.extend_from_slice(b"RIFF");
        bytes.extend_from_slice(&(36 + frames).to_le_bytes());
        bytes.extend_from_slice(b"WAVEfmt ");
        bytes.extend_from_slice(&16u32.to_le_bytes());
        bytes.extend_from_slice(&1u16.to_le_bytes()); // PCM
        bytes.extend_from_slice(&1u16.to_le_bytes()); // モノラル
        bytes.extend_from_slice(&8000u32.to_le_bytes());
        bytes.extend_from_slice(&8000u32.to_le_bytes());
        bytes.extend_from_slice(&1u16.to_le_bytes());
        bytes.extend_from_slice(&8u16.to_le_bytes());
        bytes.extend_from_slice(b"data");
        bytes.extend_from_slice(&frames.to_le_bytes());
        bytes.resize(bytes.len() + frames as usize, 128);
        bytes
    }

    // アップロードしたものを覚えて、GET でそのまま返す Qi Drive の偽物。
    #[tokio::test]
    async fn upload_stores_the_file_then_registers_it_with_its_hash() {
        use axum::routing::put;
        use std::collections::HashMap;
        use std::sync::{Arc, Mutex};

        let stored: Arc<Mutex<Vec<u8>>> = Arc::new(Mutex::new(Vec::new()));
        let for_put = stored.clone();
        let for_get = stored.clone();
        let app = Router::new().route(
            "/api/v1/content",
            put(move |Query(q): Query<HashMap<String, String>>, body: axum::body::Bytes| {
                let stored = for_put.clone();
                async move {
                    *stored.lock().unwrap() = body.to_vec();
                    let name = q.get("path").and_then(|p| p.rsplit('/').next()).unwrap_or("").to_string();
                    (
                        StatusCode::CREATED,
                        Json(serde_json::json!({"name": name, "kind": "file", "size": 0, "modified": null})),
                    )
                }
            })
            .get(move || {
                let stored = for_get.clone();
                async move { stored.lock().unwrap().clone() }
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let task = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });

        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("catalog.sqlite");
        crate::database::initialize(&db).unwrap();
        let state = AppState {
            database_path: Arc::new(db),
            qi_drive_url: Arc::from(format!("http://{address}")),
            http: reqwest::Client::new(),
        };

        let wav = silent_wav(1);
        let expected_hash = {
            use sha2::Digest;
            let mut hasher = sha2::Sha256::new();
            hasher.update(&wav);
            crate::api::hex_digest(hasher)
        };
        let (status, Json(track)) = upload_track(
            State(state),
            Query(UploadQuery {
                folder: "音楽".into(),
                name: "無音.wav".into(),
            }),
            Body::from(wav.clone()),
        )
        .await
        .unwrap();

        assert_eq!(status, StatusCode::CREATED);
        assert_eq!(track.source_path, "音楽/無音.wav");
        assert_eq!(track.content_hash.as_deref(), Some(expected_hash.as_str()));
        assert_eq!(*stored.lock().unwrap(), wav, "Qi Drive に届いた中身は、送ったものと同じ");
        task.abort();
    }

    #[tokio::test]
    async fn upload_of_the_same_content_returns_the_existing_track_without_storing_again() {
        use axum::routing::put;
        use std::sync::atomic::{AtomicUsize, Ordering};
        use std::sync::Arc;

        let puts = Arc::new(AtomicUsize::new(0));
        let counter = puts.clone();
        let stored = Arc::new(std::sync::Mutex::new(Vec::<u8>::new()));
        let for_get = stored.clone();
        let app = Router::new().route(
            "/api/v1/content",
            put(move |body: axum::body::Bytes| {
                let counter = counter.clone();
                let stored = stored.clone();
                async move {
                    counter.fetch_add(1, Ordering::SeqCst);
                    *stored.lock().unwrap() = body.to_vec();
                    (
                        StatusCode::CREATED,
                        Json(serde_json::json!({"name": "無音.wav", "kind": "file", "size": 0, "modified": null})),
                    )
                }
            })
            .get(move || {
                let stored = for_get.clone();
                async move { stored.lock().unwrap().clone() }
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let task = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });

        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("catalog.sqlite");
        crate::database::initialize(&db).unwrap();
        let state = AppState {
            database_path: Arc::new(db),
            qi_drive_url: Arc::from(format!("http://{address}")),
            http: reqwest::Client::new(),
        };
        let wav = silent_wav(1);
        let query = || UploadQuery {
            folder: "音楽".into(),
            name: "無音.wav".into(),
        };

        let (first_status, Json(first)) = upload_track(State(state.clone()), Query(query()), Body::from(wav.clone()))
            .await
            .unwrap();
        assert_eq!(first_status, StatusCode::CREATED);

        // 同じ中身をもう一度送ると、保存せず既存の曲を 200 で返す
        let (second_status, Json(second)) = upload_track(State(state), Query(query()), Body::from(wav))
            .await
            .unwrap();
        assert_eq!(second_status, StatusCode::OK);
        assert_eq!(second.id, first.id);
        assert_eq!(puts.load(Ordering::SeqCst), 1, "Qi Drive に書くのは一度だけ");
        task.abort();
    }

    #[tokio::test]
    async fn store_returns_the_name_qi_drive_saved_after_renaming() {
        let (url, task) = spawn_qi_drive(201).await;
        let saved = store_in_qi_drive(&state_for(url), "音楽/海.flac", Body::from("abc"))
            .await
            .unwrap();
        // 同じ名前があったときに Qi Drive が付けた名前で登録できる
        assert_eq!(saved, "海 (1).flac");
        task.abort();
    }

    #[tokio::test]
    async fn store_reports_qi_drive_errors_with_its_message() {
        let (url, task) = spawn_qi_drive(400).await;
        let error = store_in_qi_drive(&state_for(url), "x.flac", Body::from("abc"))
            .await
            .err()
            .expect("400 は失敗になる");
        use axum::response::IntoResponse;
        assert_eq!(error.into_response().status(), StatusCode::BAD_GATEWAY);
        task.abort();
    }
}
