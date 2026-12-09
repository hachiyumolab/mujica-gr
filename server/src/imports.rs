use crate::{
    api::{self, AppState},
    database,
    error::ApiError,
};
use axum::{
    extract::{Path, State},
    http::StatusCode,
    routing::{get, post},
    Json, Router,
};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
struct StartRequest {
    #[serde(default)]
    path: String,
}

#[derive(Deserialize)]
struct Tree {
    files: Vec<TreeFile>,
    links: Vec<String>,
    truncated: bool,
}

#[derive(Deserialize)]
struct TreeFile {
    path: String,
}

#[derive(Serialize)]
struct Failure {
    path: String,
    code: String,
    message: String,
}

#[derive(Serialize)]
struct Job {
    id: String,
    source_path: String,
    rescan: bool,
    status: String,
    total: i64,
    processed: i64,
    imported: i64,
    failed: i64,
    skipped_links: i64,
    error: Option<String>,
    created_at: String,
    updated_at: String,
    failures: Vec<Failure>,
    failures_truncated: bool,
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/v1/import-jobs", post(start).get(list))
        .route("/api/v1/rescan-jobs", post(start_rescan))
        .route("/api/v1/import-jobs/{id}", get(read))
        .route("/api/v1/import-jobs/{id}/cancel", post(cancel))
        .route("/api/v1/import-jobs/{id}/resume", post(resume))
        .route(
            "/api/v1/import-jobs/{id}/retry-failures",
            post(retry_failures),
        )
}

fn db_error(error: rusqlite::Error) -> ApiError {
    ApiError::internal(format!("取り込みジョブの DB 操作に失敗しました: {error}"))
}

fn job(conn: &rusqlite::Connection, id: &str) -> Result<Job, ApiError> {
    let mut job = conn.query_row(
        "SELECT id, source_path, status, total, processed, imported, failed, skipped_links, error, created_at, updated_at, rescan
         FROM import_jobs WHERE id = ?1",
        [id],
        |row| Ok(Job {
            id: row.get(0)?, source_path: row.get(1)?, status: row.get(2)?,
            total: row.get(3)?, processed: row.get(4)?, imported: row.get(5)?,
            failed: row.get(6)?, skipped_links: row.get(7)?, error: row.get(8)?,
            created_at: row.get(9)?, updated_at: row.get(10)?, rescan: row.get(11)?,
            failures: Vec::new(), failures_truncated: false,
        }),
    ).optional().map_err(db_error)?
        .ok_or_else(|| ApiError::not_found("取り込みジョブが見つかりません"))?;
    let mut statement = conn.prepare(
        "SELECT source_path, code, message FROM import_job_failures WHERE job_id = ?1 ORDER BY rowid LIMIT 100"
    ).map_err(db_error)?;
    job.failures = statement
        .query_map([id], |row| {
            Ok(Failure {
                path: row.get(0)?,
                code: row.get(1)?,
                message: row.get(2)?,
            })
        })
        .map_err(db_error)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(db_error)?;
    job.failures_truncated = job.failed > job.failures.len() as i64;
    Ok(job)
}

async fn start(
    State(state): State<AppState>,
    Json(request): Json<StartRequest>,
) -> Result<(StatusCode, Json<Job>), ApiError> {
    start_job(state, request, false).await
}

async fn start_rescan(
    State(state): State<AppState>,
    Json(request): Json<StartRequest>,
) -> Result<(StatusCode, Json<Job>), ApiError> {
    start_job(state, request, true).await
}

async fn start_job(
    state: AppState,
    request: StartRequest,
    rescan: bool,
) -> Result<(StatusCode, Json<Job>), ApiError> {
    // `/` だけの指定は保存ルートとして扱う（Qi Drive と同じ）
    let source_path = if request.path.trim_matches('/').is_empty() {
        String::new()
    } else {
        api::normalize_source_path(&request.path)?
    };
    let db_path = state.database_path.clone();
    let folder = source_path.clone();
    let id = uuid::Uuid::new_v4().to_string();
    let job_id = id.clone();
    let initial = tokio::task::spawn_blocking(move || {
        let mut conn = database::open(&db_path)?;
        let tx = conn.transaction().map_err(db_error)?;
        tx.execute(
            "INSERT INTO import_jobs(id, source_path, status, rescan) VALUES (?1, ?2, 'queued', ?3)",
            params![job_id, folder, rescan],
        )
        .map_err(|e| {
            if matches!(&e, rusqlite::Error::SqliteFailure(code, _) if code.extended_code == 2067) {
                ApiError::new(
                    StatusCode::CONFLICT,
                    "import_job_active",
                    "別の取り込みジョブが実行中です",
                )
            } else {
                db_error(e)
            }
        })?;
        if rescan {
            // フォルダ自身や似た名前の別フォルダを含めず、配下の登録曲を選ぶ。
            let prefix = format!("{folder}/");
            let total = tx.execute(
                "INSERT INTO import_job_items(job_id, position, source_path, track_id)
                 SELECT ?1, ROW_NUMBER() OVER (ORDER BY source_path) - 1, source_path, id
                 FROM tracks WHERE ?2 = '/' OR substr(source_path, 1, length(?2)) = ?2",
                params![job_id, prefix],
            ).map_err(db_error)?;
            tx.execute(
                "UPDATE import_jobs SET total = ?2, snapshot_ready = 1 WHERE id = ?1",
                params![job_id, total as i64],
            ).map_err(db_error)?;
        }
        let initial = job(&tx, &job_id)?;
        tx.commit().map_err(db_error)?;
        Ok::<_, ApiError>(initial)
    })
    .await
    .map_err(|e| ApiError::internal(format!("ジョブ作成が中断されました: {e}")))??;
    spawn_worker(state, id, source_path);
    Ok((StatusCode::ACCEPTED, Json(initial)))
}

fn spawn_worker(state: AppState, id: String, source_path: String) {
    tokio::spawn(async move {
        if let Err(error) = run(&state, &id, &source_path).await {
            eprintln!("取り込みジョブ {id}: {}", error.message());
            if let Ok(conn) = database::open(&state.database_path) {
                let _ = conn.execute(
                    "UPDATE import_jobs SET status = CASE WHEN status = 'cancelling' THEN 'cancelled' ELSE 'failed' END, error = ?2, updated_at = CURRENT_TIMESTAMP WHERE id = ?1 AND status IN ('queued', 'running', 'cancelling')",
                    params![id, error.message()],
                );
            }
        }
    });
}

async fn cancel(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<Job>, ApiError> {
    let path = state.database_path.clone();
    let value = tokio::task::spawn_blocking(move || {
        let mut conn = database::open(&path)?;
        let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(db_error)?;
        let current = job(&tx, &id)?;
        match current.status.as_str() {
            "queued" | "running" => {
                tx.execute("UPDATE import_jobs SET status = 'cancelling', updated_at = CURRENT_TIMESTAMP WHERE id = ?1", [&id]).map_err(db_error)?;
            }
            "cancelling" | "cancelled" => {}
            _ => return Err(ApiError::new(StatusCode::CONFLICT, "job_not_active", "実行中のジョブではありません")),
        }
        let updated = job(&tx, &id)?;
        tx.commit().map_err(db_error)?;
        Ok::<_, ApiError>(updated)
    }).await.map_err(|e| ApiError::internal(format!("ジョブ取り消しが中断されました: {e}")))??;
    Ok(Json(value))
}

async fn resume(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<(StatusCode, Json<Job>), ApiError> {
    let path = state.database_path.clone();
    let job_id = id.clone();
    let value = tokio::task::spawn_blocking(move || {
        let mut conn = database::open(&path)?;
        let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(db_error)?;
        let current = job(&tx, &job_id)?;
        if !matches!(current.status.as_str(), "interrupted" | "cancelled" | "failed") {
            return Err(ApiError::new(StatusCode::CONFLICT, "job_not_resumable", "このジョブは再開できません"));
        }
        let active: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM import_jobs WHERE status IN ('queued', 'running', 'cancelling'))", [], |row| row.get(0)).map_err(db_error)?;
        if active {
            return Err(ApiError::new(StatusCode::CONFLICT, "import_job_active", "別の取り込みジョブが実行中です"));
        }
        tx.execute("UPDATE import_jobs SET status = 'queued', error = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?1", [&job_id]).map_err(db_error)?;
        let updated = job(&tx, &job_id)?;
        tx.commit().map_err(db_error)?;
        Ok::<_, ApiError>(updated)
    }).await.map_err(|e| ApiError::internal(format!("ジョブ再開が中断されました: {e}")))??;
    spawn_worker(state, id, value.source_path.clone());
    Ok((StatusCode::ACCEPTED, Json(value)))
}

async fn retry_failures(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<(StatusCode, Json<Job>), ApiError> {
    let path = state.database_path.clone();
    let job_id = id.clone();
    let value = tokio::task::spawn_blocking(move || {
        let mut conn = database::open(&path)?;
        let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(db_error)?;
        let current = job(&tx, &job_id)?;
        if !matches!(current.status.as_str(), "completed" | "interrupted" | "cancelled" | "failed") {
            return Err(ApiError::new(StatusCode::CONFLICT, "job_not_resumable", "このジョブは再試行できません"));
        }
        let active: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM import_jobs WHERE status IN ('queued', 'running', 'cancelling'))", [], |row| row.get(0)
        ).map_err(db_error)?;
        if active {
            return Err(ApiError::new(StatusCode::CONFLICT, "import_job_active", "別の取り込みジョブが実行中です"));
        }
        let count = tx.execute("UPDATE import_job_items SET status = 'pending' WHERE job_id = ?1 AND status = 'failed'", [&job_id]).map_err(db_error)?;
        if count == 0 || count as i64 != current.failed {
            return Err(ApiError::new(StatusCode::CONFLICT, "failures_not_retryable", "再試行可能な失敗項目がありません。旧ジョブはフォルダを再取り込みしてください"));
        }
        tx.execute("DELETE FROM import_job_failures WHERE job_id = ?1", [&job_id]).map_err(db_error)?;
        tx.execute("UPDATE import_jobs SET status = 'queued', processed = processed - ?2, failed = 0, error = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?1",
            params![job_id, count as i64]).map_err(db_error)?;
        let updated = job(&tx, &job_id)?;
        tx.commit().map_err(db_error)?;
        Ok::<_, ApiError>(updated)
    }).await.map_err(|e| ApiError::internal(format!("失敗分の再試行が中断されました: {e}")))??;
    spawn_worker(state, id, value.source_path.clone());
    Ok((StatusCode::ACCEPTED, Json(value)))
}

async fn list(State(state): State<AppState>) -> Result<Json<Vec<Job>>, ApiError> {
    let path = state.database_path.clone();
    let jobs = tokio::task::spawn_blocking(move || {
        let conn = database::open(&path)?;
        let mut stmt = conn
            .prepare("SELECT id FROM import_jobs ORDER BY rowid DESC LIMIT 100")
            .map_err(db_error)?;
        let ids = stmt
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(db_error)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(db_error)?;
        ids.iter()
            .map(|id| job(&conn, id))
            .collect::<Result<Vec<_>, _>>()
    })
    .await
    .map_err(|e| ApiError::internal(format!("ジョブ一覧の取得が中断されました: {e}")))??;
    Ok(Json(jobs))
}

async fn read(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<Job>, ApiError> {
    let path = state.database_path.clone();
    let value = tokio::task::spawn_blocking(move || job(&database::open(&path)?, &id))
        .await
        .map_err(|e| ApiError::internal(format!("ジョブ取得が中断されました: {e}")))??;
    Ok(Json(value))
}

fn audio_path(path: &str) -> bool {
    let ext = path
        .rsplit_once('.')
        .map(|(_, ext)| ext.to_ascii_lowercase());
    matches!(
        ext.as_deref(),
        Some(
            "mp3"
                | "flac"
                | "m4a"
                | "mp4"
                | "aac"
                | "wav"
                | "aiff"
                | "aif"
                | "ogg"
                | "opus"
                | "ape"
                | "mpc"
                | "wv"
                | "spx"
        )
    )
}

async fn run(state: &AppState, id: &str, folder: &str) -> Result<(), ApiError> {
    let conn = database::open(&state.database_path)?;
    conn.execute(
        "UPDATE import_jobs SET status = 'running', updated_at = CURRENT_TIMESTAMP WHERE id = ?1 AND status = 'queued'",
        [id],
    )
    .map_err(db_error)?;
    let ready: bool = conn
        .query_row(
            "SELECT snapshot_ready FROM import_jobs WHERE id = ?1",
            [id],
            |row| row.get(0),
        )
        .map_err(db_error)?;
    drop(conn);
    if finish_if_cancelled(state, id)? {
        return Ok(());
    }
    if !ready {
        let mut response = state
            .http
            .get(format!(
                "{}/api/v1/tree",
                state.qi_drive_url.trim_end_matches('/')
            ))
            .timeout(std::time::Duration::from_secs(30))
            .query(&[("path", folder)])
            .send()
            .await
            .map_err(|e| {
                ApiError::bad_gateway(
                    "qi_drive_unreachable",
                    format!("Qi Drive に接続できません: {e}"),
                )
            })?;
        if !response.status().is_success() {
            return Err(ApiError::bad_gateway(
                "qi_drive_tree_failed",
                format!(
                    "Qi Drive の一覧取得に失敗しました（HTTP {}）",
                    response.status()
                ),
            ));
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|e| {
            ApiError::bad_gateway("qi_drive_tree_failed", format!("一覧を読み取れません: {e}"))
        })? {
            if bytes.len().saturating_add(chunk.len()) > 32 * 1024 * 1024 {
                return Err(ApiError::bad_gateway(
                    "qi_drive_tree_too_large",
                    "Qi Drive の一覧が大きすぎます。小さいフォルダを指定してください",
                ));
            }
            bytes.extend_from_slice(&chunk);
        }
        let tree: Tree = serde_json::from_slice(&bytes).map_err(|e| {
            ApiError::bad_gateway(
                "qi_drive_tree_invalid",
                format!("一覧の形式が不正です: {e}"),
            )
        })?;
        if tree.truncated {
            return Err(ApiError::bad_gateway(
                "qi_drive_tree_truncated",
                "Qi Drive の一覧が上限を超えました。小さいフォルダを指定してください",
            ));
        }
        let files: Vec<String> = tree
            .files
            .into_iter()
            .filter(|file| audio_path(&file.path))
            .map(|file| {
                if folder.is_empty() {
                    file.path
                } else {
                    format!("{folder}/{}", file.path)
                }
            })
            .collect();
        let mut conn = database::open(&state.database_path)?;
        let tx = conn.transaction().map_err(db_error)?;
        tx.execute("DELETE FROM import_job_failures WHERE job_id = ?1", [id])
            .map_err(db_error)?;
        tx.execute("DELETE FROM import_job_items WHERE job_id = ?1", [id])
            .map_err(db_error)?;
        {
            let mut insert = tx.prepare("INSERT INTO import_job_items(job_id, position, source_path) VALUES (?1, ?2, ?3)").map_err(db_error)?;
            for (position, path) in files.iter().enumerate() {
                insert
                    .execute(params![id, position as i64, path])
                    .map_err(db_error)?;
            }
        }
        tx.execute("UPDATE import_jobs SET total = ?2, processed = 0, imported = 0, failed = 0, skipped_links = ?3, snapshot_ready = 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?1",
        params![id, files.len() as i64, tree.links.len() as i64]).map_err(db_error)?;
        tx.commit().map_err(db_error)?;
    }
    loop {
        if finish_if_cancelled(state, id)? {
            return Ok(());
        }
        let next: Option<(i64, String, Option<String>)> = database::open(&state.database_path)?
            .query_row("SELECT position, source_path, track_id FROM import_job_items WHERE job_id = ?1 AND status = 'pending' ORDER BY position LIMIT 1", [id], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
            .optional().map_err(db_error)?;
        let Some((position, path, track_id)) = next else {
            break;
        };
        let result = match api::normalize_source_path(&path) {
            Ok(path) => {
                let expected = track_id.map(|id| (id, path.clone()));
                api::import_source_path(state.clone(), path, expected).await
            }
            Err(error) => Err(error),
        };
        let mut conn = database::open(&state.database_path)?;
        let tx = conn.transaction().map_err(db_error)?;
        let item_status = if result.is_ok() {
            "processed"
        } else {
            "failed"
        };
        match result {
            Ok(_) => {
                tx.execute("UPDATE import_jobs SET processed = processed + 1, imported = imported + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?1", [id]).map_err(db_error)?;
            }
            Err(error) => {
                tx.execute("INSERT INTO import_job_failures(job_id, source_path, code, message) VALUES (?1, ?2, ?3, ?4)",
                    params![id, path, error.code(), error.message()]).map_err(db_error)?;
                tx.execute("UPDATE import_jobs SET processed = processed + 1, failed = failed + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?1", [id]).map_err(db_error)?;
            }
        }
        tx.execute(
            "UPDATE import_job_items SET status = ?3 WHERE job_id = ?1 AND position = ?2",
            params![id, position, item_status],
        )
        .map_err(db_error)?;
        tx.commit().map_err(db_error)?;
    }
    database::open(&state.database_path)?.execute(
        "UPDATE import_jobs SET status = CASE WHEN status = 'cancelling' THEN 'cancelled' ELSE 'completed' END, updated_at = CURRENT_TIMESTAMP WHERE id = ?1 AND status IN ('running', 'cancelling')", [id]
    ).map_err(db_error)?;
    Ok(())
}

fn finish_if_cancelled(state: &AppState, id: &str) -> Result<bool, ApiError> {
    let conn = database::open(&state.database_path)?;
    let changed = conn.execute("UPDATE import_jobs SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP WHERE id = ?1 AND status = 'cancelling'", [id]).map_err(db_error)?;
    Ok(changed > 0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    #[tokio::test]
    async fn folder_job_reports_success_failure_and_restart() {
        let upstream = Router::new()
            .route(
                "/api/v1/tree",
                get(|| async {
                    Json(serde_json::json!({
                        "files": [{"path":"song.wav"}, {"path":"bad.mp3"}, {"path":"note.txt"}],
                        "links": ["linked-folder"], "truncated": false
                    }))
                }),
            )
            .route(
                "/api/v1/content",
                get(
                    |axum::extract::Query(query): axum::extract::Query<
                        std::collections::HashMap<String, String>,
                    >| async move {
                        if query
                            .get("path")
                            .is_some_and(|path| path.ends_with("bad.mp3"))
                        {
                            return vec![1, 2, 3];
                        }
                        let mut wav = vec![0u8; 16044];
                        wav[0..4].copy_from_slice(b"RIFF");
                        wav[4..8].copy_from_slice(&(16036u32).to_le_bytes());
                        wav[8..16].copy_from_slice(b"WAVEfmt ");
                        wav[16..20].copy_from_slice(&16u32.to_le_bytes());
                        wav[20..22].copy_from_slice(&1u16.to_le_bytes());
                        wav[22..24].copy_from_slice(&1u16.to_le_bytes());
                        wav[24..28].copy_from_slice(&8000u32.to_le_bytes());
                        wav[28..32].copy_from_slice(&16000u32.to_le_bytes());
                        wav[32..34].copy_from_slice(&2u16.to_le_bytes());
                        wav[34..36].copy_from_slice(&16u16.to_le_bytes());
                        wav[36..40].copy_from_slice(b"data");
                        wav[40..44].copy_from_slice(&16000u32.to_le_bytes());
                        wav
                    },
                ),
            );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let upstream_task =
            tokio::spawn(async move { axum::serve(listener, upstream).await.unwrap() });
        let temp = tempfile::tempdir().unwrap();
        let db = temp.path().join("catalog.sqlite");
        database::initialize(&db).unwrap();
        let state = AppState {
            database_path: Arc::new(db.clone()),
            qi_drive_url: Arc::from(format!("http://{address}")),
            http: reqwest::Client::new(),
        };
        let conn = database::open(&db).unwrap();
        conn.execute(
            "INSERT INTO import_jobs(id, source_path, status) VALUES ('job', 'album', 'queued')",
            [],
        )
        .unwrap();
        drop(conn);
        let conflict = start(
            State(state.clone()),
            Json(StartRequest {
                path: String::new(),
            }),
        )
        .await
        .err()
        .expect("active job must block a second job");
        assert_eq!(conflict.status(), StatusCode::CONFLICT);
        run(&state, "job", "album").await.unwrap();
        let conn = database::open(&db).unwrap();
        let result = job(&conn, "job").unwrap();
        assert_eq!(result.status, "completed");
        assert_eq!(
            (
                result.total,
                result.processed,
                result.imported,
                result.failed,
                result.skipped_links
            ),
            (2, 2, 1, 1, 1)
        );
        assert_eq!(result.failures[0].path, "album/bad.mp3");
        assert_eq!(database::list(&db, None, 10, 0).unwrap().1, 1);
        drop(conn);
        let _ = retry_failures(State(state.clone()), Path("job".into()))
            .await
            .unwrap();
        let mut retried = false;
        for _ in 0..100 {
            let current = job(&database::open(&db).unwrap(), "job").unwrap();
            if current.status == "completed" {
                assert_eq!(
                    (current.processed, current.imported, current.failed),
                    (2, 1, 1)
                );
                assert_eq!(current.failures.len(), 1);
                retried = true;
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        }
        assert!(retried);
        let original = database::list(&db, None, 10, 0).unwrap().0.remove(0);
        let neighbor = api::import_source_path(state.clone(), "album-extra/song.wav".into(), None)
            .await
            .unwrap();
        let conn = database::open(&db).unwrap();
        conn.execute("UPDATE tracks SET artist = '古いアーティスト', cover_hash = 'old'", [])
            .unwrap();
        drop(conn);

        // 読み直しでは未登録ファイルを取り込まず、同名で始まる隣のフォルダも更新しない。
        let (_, Json(rescan)) = start_rescan(
            State(state.clone()),
            Json(StartRequest { path: "album".into() }),
        )
        .await
        .unwrap();
        assert!(rescan.rescan);
        assert_eq!(rescan.total, 1);
        let mut rescanned = false;
        for _ in 0..100 {
            let current = job(&database::open(&db).unwrap(), &rescan.id).unwrap();
            if current.status == "completed" {
                assert_eq!((current.processed, current.imported, current.failed), (1, 1, 0));
                rescanned = true;
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        }
        assert!(rescanned);
        let updated = database::get(&db, &original.id).unwrap().unwrap();
        assert_eq!(updated.artist, None);
        assert_eq!(updated.cover_hash, None);
        let neighbor = database::get(&db, &neighbor.id).unwrap().unwrap();
        assert_eq!(neighbor.artist.as_deref(), Some("古いアーティスト"));
        assert_eq!(database::list(&db, None, 10, 0).unwrap().1, 2);

        let conn = database::open(&db).unwrap();
        conn.execute(
            "INSERT INTO import_jobs(id, source_path, status) VALUES ('pending', '', 'running')",
            [],
        )
        .unwrap();
        drop(conn);
        database::initialize(&db).unwrap();
        let result = job(&database::open(&db).unwrap(), "pending").unwrap();
        assert_eq!(result.status, "interrupted");
        let conn = database::open(&db).unwrap();
        conn.execute("INSERT INTO import_jobs(id, source_path, status, total, processed, imported, snapshot_ready) VALUES ('resume-test', 'album', 'queued', 2, 1, 1, 1)", []).unwrap();
        conn.execute("INSERT INTO import_job_items(job_id, position, source_path, status) VALUES ('resume-test', 0, 'album/existing.wav', 'processed'), ('resume-test', 1, 'album/song.wav', 'pending')", []).unwrap();
        drop(conn);
        let cancelled = cancel(State(state.clone()), Path("resume-test".into()))
            .await
            .unwrap()
            .0;
        assert_eq!(cancelled.status, "cancelling");
        run(&state, "resume-test", "album").await.unwrap();
        assert_eq!(
            job(&database::open(&db).unwrap(), "resume-test")
                .unwrap()
                .status,
            "cancelled"
        );
        let _ = resume(State(state.clone()), Path("resume-test".into()))
            .await
            .unwrap();
        let mut completed = false;
        for _ in 0..100 {
            let result = job(&database::open(&db).unwrap(), "resume-test").unwrap();
            if result.status == "completed" {
                assert_eq!((result.total, result.processed, result.imported), (2, 2, 2));
                completed = true;
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        }
        assert!(completed, "resumed job did not complete");
        upstream_task.abort();
    }

    // テスト用に、ジョブを直接 DB へ入れる（ワーカーは起動しない）
    fn insert_job(db: &std::path::Path, id: &str, status: &str) {
        let conn = database::open(db).unwrap();
        conn.execute(
            "INSERT INTO import_jobs(id, source_path, status) VALUES (?1, 'Music', ?2)",
            params![id, status],
        )
        .unwrap();
    }

    fn state_for(db: &std::path::Path) -> AppState {
        AppState {
            database_path: Arc::new(db.to_path_buf()),
            qi_drive_url: Arc::from("http://127.0.0.1:9"),
            http: reqwest::Client::new(),
        }
    }

    #[tokio::test]
    async fn cancel_marks_an_active_job_as_cancelling() {
        let temp = tempfile::tempdir().unwrap();
        let db = temp.path().join("catalog.sqlite");
        database::initialize(&db).unwrap();
        insert_job(&db, "running-job", "running");

        let Json(job) = cancel(State(state_for(&db)), Path("running-job".into()))
            .await
            .unwrap();
        assert_eq!(job.status, "cancelling");
    }

    #[tokio::test]
    async fn finished_jobs_cannot_be_cancelled_or_resumed() {
        let temp = tempfile::tempdir().unwrap();
        let db = temp.path().join("catalog.sqlite");
        database::initialize(&db).unwrap();
        insert_job(&db, "done-job", "completed");

        let cancel_error = cancel(State(state_for(&db)), Path("done-job".into()))
            .await
            .err()
            .expect("完了したジョブは取り消せない");
        assert_eq!(cancel_error.status(), StatusCode::CONFLICT);
        assert_eq!(cancel_error.code(), "job_not_active");

        let resume_error = resume(State(state_for(&db)), Path("done-job".into()))
            .await
            .err()
            .expect("完了したジョブは再開できない");
        assert_eq!(resume_error.status(), StatusCode::CONFLICT);
        assert_eq!(resume_error.code(), "job_not_resumable");
    }

    #[tokio::test]
    async fn a_new_folder_job_is_refused_while_another_is_active() {
        let temp = tempfile::tempdir().unwrap();
        let db = temp.path().join("catalog.sqlite");
        database::initialize(&db).unwrap();
        // 進行中のジョブが一つある。同時に二つは動かさない（一意の制約で守る）
        insert_job(&db, "busy-job", "queued");

        let error = start(
            State(state_for(&db)),
            Json(StartRequest {
                path: "Other".into(),
            }),
        )
        .await
        .err()
        .expect("実行中のジョブがあれば、新しく始めない");
        assert_eq!(error.status(), StatusCode::CONFLICT);
        assert_eq!(error.code(), "import_job_active");
    }
}
