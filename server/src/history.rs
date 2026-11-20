use crate::{api::AppState, database, error::ApiError};
use axum::{
    extract::{Query, State},
    http::StatusCode,
    routing::get,
    Json, Router,
};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
struct RecordRequest {
    track_id: String,
}

#[derive(Deserialize)]
struct ListQuery {
    limit: Option<u32>,
    before_id: Option<i64>,
}

#[derive(Serialize)]
struct HistoryEntry {
    id: i64,
    track_id: String,
    played_at: String,
}

pub fn router() -> Router<AppState> {
    Router::new().route("/api/v1/history", get(list).post(record))
}

async fn record(
    State(state): State<AppState>,
    Json(request): Json<RecordRequest>,
) -> Result<(StatusCode, Json<HistoryEntry>), ApiError> {
    let path = state.database_path.clone();
    let entry = tokio::task::spawn_blocking(move || {
        let conn = database::open(&path)?;
        let row: Option<HistoryEntry> = conn
            .query_row(
                "INSERT INTO playback_history(track_id)
             SELECT id FROM tracks WHERE id = ?1
             RETURNING id, track_id, played_at",
                [request.track_id],
                |row| {
                    Ok(HistoryEntry {
                        id: row.get(0)?,
                        track_id: row.get(1)?,
                        played_at: row.get(2)?,
                    })
                },
            )
            .optional()
            .map_err(|e| ApiError::internal(format!("再生履歴を記録できません: {e}")))?;
        row.ok_or_else(|| ApiError::not_found("ライブラリに登録された曲が見つかりません"))
    })
    .await
    .map_err(|e| ApiError::internal(format!("再生履歴の記録が中断されました: {e}")))??;
    Ok((StatusCode::CREATED, Json(entry)))
}

async fn list(
    State(state): State<AppState>,
    Query(query): Query<ListQuery>,
) -> Result<Json<Vec<HistoryEntry>>, ApiError> {
    if query.before_id.is_some_and(|id| id <= 0) {
        return Err(ApiError::bad_request(
            "invalid_before_id",
            "before_id は正の整数で指定してください",
        ));
    }
    let limit = query.limit.unwrap_or(100).clamp(1, 500);
    let path = state.database_path.clone();
    let items = tokio::task::spawn_blocking(move || {
        let conn = database::open(&path)?;
        let mut statement = conn
            .prepare(
                "SELECT id, track_id, played_at FROM playback_history
             WHERE (?1 IS NULL OR id < ?1) ORDER BY id DESC LIMIT ?2",
            )
            .map_err(|e| ApiError::internal(format!("再生履歴を取得できません: {e}")))?;
        let items = statement
            .query_map(params![query.before_id, limit], |row| {
                Ok(HistoryEntry {
                    id: row.get(0)?,
                    track_id: row.get(1)?,
                    played_at: row.get(2)?,
                })
            })
            .map_err(|e| ApiError::internal(format!("再生履歴を取得できません: {e}")))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| ApiError::internal(format!("再生履歴を読み込めません: {e}")))?;
        Ok::<_, ApiError>(items)
    })
    .await
    .map_err(|e| ApiError::internal(format!("再生履歴の取得が中断されました: {e}")))??;
    Ok(Json(items))
}
