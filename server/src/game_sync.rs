// ゲーム（クイズ）の記録を、端末の間で合わせる（F25）。
// 記録は「どの一覧か（board。形式・難易度・アーティスト）」と「出した時刻（at）」で見分け、足し合わせるだけで消さない。
// 順位の決め方は端末側が持つので、サーバーは中身を解釈しない。
use crate::{api::AppState, database, error::ApiError};
use axum::{extract::State, routing::post, Json, Router};
use rusqlite::{params, Connection, TransactionBehavior};
use serde::{Deserialize, Serialize};

const MAX_RECORDS: usize = 1000;

#[derive(Deserialize, Serialize, Debug, Clone, PartialEq)]
pub struct GameRecord {
    pub board: String,
    pub at: i64,
    pub correct: i64,
    pub answered: i64,
    pub planned: i64,
    pub total_sec: f64,
    pub cleared: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub speed: Option<f64>,
}

#[derive(Deserialize, Serialize)]
pub struct GameSync {
    #[serde(default)]
    pub records: Vec<GameRecord>,
}

pub fn router() -> Router<AppState> {
    Router::new().route("/api/v1/sync/game", post(sync))
}

// 端末の記録を足して、サーバーにある記録を全部返す
async fn sync(State(state): State<AppState>, Json(request): Json<GameSync>) -> Result<Json<GameSync>, ApiError> {
    if request.records.len() > MAX_RECORDS {
        return Err(ApiError::bad_request("invalid_record", "一度に送れる記録は 1000 件までです"));
    }
    let path = state.database_path.clone();
    let records = tokio::task::spawn_blocking(move || {
        let mut connection = database::open(&path)?;
        add(&mut connection, &request.records)?;
        all(&connection)
    })
    .await
    .map_err(|e| ApiError::internal(format!("同期が中断されました: {e}")))??;
    Ok(Json(GameSync { records }))
}

fn failed(e: rusqlite::Error) -> ApiError {
    ApiError::internal(format!("ゲームの記録を読み書きできません: {e}"))
}

// 記録の形の検査
pub fn validate(records: &[GameRecord]) -> Result<(), ApiError> {
    let bad = records.iter().any(|r| {
        r.board.is_empty()
            || r.board.len() > 512
            || r.at < 0
            || r.correct < 0
            || r.answered < r.correct
            || r.planned < 0
            || !(r.total_sec.is_finite() && r.total_sec >= 0.0)
            || r.speed.is_some_and(|s| !(s.is_finite() && s >= 0.0))
    });
    if bad {
        return Err(ApiError::bad_request("invalid_record", "ゲームの記録の形が正しくありません"));
    }
    Ok(())
}

// 記録を足す。同じ記録（一覧と時刻が同じ）があれば、そのままにする（何度送っても増えない）
pub fn add(connection: &mut Connection, records: &[GameRecord]) -> Result<(), ApiError> {
    validate(records)?;
    let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate).map_err(failed)?;
    for r in records {
        transaction
            .execute(
                "INSERT OR IGNORE INTO game_records(board, at, correct, answered, planned, total_sec, cleared, speed)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![r.board, r.at, r.correct, r.answered, r.planned, r.total_sec, r.cleared, r.speed],
            )
            .map_err(failed)?;
    }
    transaction.commit().map_err(failed)
}

pub fn all(connection: &Connection) -> Result<Vec<GameRecord>, ApiError> {
    let mut statement = connection
        .prepare("SELECT board, at, correct, answered, planned, total_sec, cleared, speed FROM game_records ORDER BY board, at")
        .map_err(failed)?;
    let rows = statement
        .query_map([], |row| {
            Ok(GameRecord {
                board: row.get(0)?,
                at: row.get(1)?,
                correct: row.get(2)?,
                answered: row.get(3)?,
                planned: row.get(4)?,
                total_sec: row.get(5)?,
                cleared: row.get(6)?,
                speed: row.get(7)?,
            })
        })
        .map_err(failed)?;
    rows.collect::<rusqlite::Result<Vec<_>>>().map_err(failed)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn db() -> (tempfile::TempDir, Connection) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("catalog.sqlite");
        database::initialize(&path).unwrap();
        let connection = database::open(&path).unwrap();
        (dir, connection)
    }

    fn record(board: &str, at: i64, correct: i64) -> GameRecord {
        GameRecord { board: board.into(), at, correct, answered: 10, planned: 10, total_sec: 12.5, cleared: true, speed: None }
    }

    #[test]
    fn 別の端末の記録は足し合わせ_同じ記録は増えない() {
        let (_dir, mut c) = db();
        add(&mut c, &[record("a", 1, 5)]).unwrap();
        add(&mut c, &[record("a", 1, 5), record("a", 2, 7), record("b", 1, 3)]).unwrap();
        assert_eq!(all(&c).unwrap(), vec![record("a", 1, 5), record("a", 2, 7), record("b", 1, 3)]);
    }

    #[test]
    fn 形がおかしい記録は_1件も書かずに断る() {
        let (_dir, mut c) = db();
        assert!(add(&mut c, &[record("a", 1, 5), record("", 2, 1)]).is_err());
        assert!(add(&mut c, &[record("a", 3, 11)]).is_err());
        assert!(all(&c).unwrap().is_empty());
    }
}
