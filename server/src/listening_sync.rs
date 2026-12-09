// 端末の間で、お気に入り・スター付き・過去のリスト・再生の記録を合わせる。
// サーバーは中身を解釈せず、(種類, キー) ごとの最新の値を持つ。値が null のものは「外した」という記録。
// 端末は、自分の変更を送り、前回の続き（since）より後の変更を受け取る。
use crate::{api::AppState, database, error::ApiError};
use axum::{extract::State, routing::post, Json, Router};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::Value;

const MAX_CHANGES: usize = 1000;
const PAGE: i64 = 2000;
const KINDS: &[&str] = &["like", "star", "order", "past", "since", "listen"];

#[derive(Deserialize, Serialize, Debug, Clone, PartialEq)]
pub struct Record {
    pub kind: String,
    pub key: String,
    pub value: Option<Value>,
    pub at: i64, // 端末で操作した時刻（ミリ秒）。0 は、同期を始める前からあったもの
}

#[derive(Deserialize)]
pub struct SyncRequest {
    since: i64,
    #[serde(default)]
    changes: Vec<Record>,
}

#[derive(Serialize)]
pub struct SyncResponse {
    seq: i64,
    more: bool,
    changes: Vec<Record>,
}

pub fn router() -> Router<AppState> {
    Router::new().route("/api/v1/sync/listening", post(sync))
}

async fn sync(
    State(state): State<AppState>,
    Json(request): Json<SyncRequest>,
) -> Result<Json<SyncResponse>, ApiError> {
    let path = state.database_path.clone();
    let response = tokio::task::spawn_blocking(move || {
        let mut connection = database::open(&path)?;
        exchange(&mut connection, request)
    })
    .await
    .map_err(|e| ApiError::internal(format!("同期が中断されました: {e}")))??;
    Ok(Json(response))
}

fn failed(e: rusqlite::Error) -> ApiError {
    ApiError::internal(format!("同期の記録を読み書きできません: {e}"))
}

fn counted(value: &Option<Value>) -> bool {
    value.as_ref().and_then(|v| v.get("counted")).and_then(Value::as_bool) == Some(true)
}

fn find(connection: &Connection, kind: &str, key: &str) -> rusqlite::Result<Option<Record>> {
    connection
        .query_row(
            "SELECT kind, key, value, updated_at FROM listening_sync WHERE kind = ?1 AND key = ?2",
            params![kind, key],
            read_record,
        )
        .optional()
}

fn read_record(row: &rusqlite::Row<'_>) -> rusqlite::Result<Record> {
    let value: Option<String> = row.get(2)?;
    Ok(Record {
        kind: row.get(0)?,
        key: row.get(1)?,
        value: value.and_then(|text| serde_json::from_str(&text).ok()),
        at: row.get(3)?,
    })
}

// 送られた変更を取り込んだ後の値。今のままでよければ None
fn merged(current: Option<&Record>, incoming: &Record) -> Option<Record> {
    let Some(current) = current else { return Some(incoming.clone()) };
    let mut next = if incoming.at > current.at { incoming.clone() } else { current.clone() };
    // 再生の記録の「ちゃんと聴いた」は、一度付いたら、どちらが新しくても外れない
    if incoming.kind == "listen" && (counted(&current.value) || counted(&incoming.value)) {
        if let Some(Value::Object(object)) = next.value.as_mut() {
            object.insert("counted".into(), Value::Bool(true));
        }
    }
    (next != *current).then_some(next)
}

// 記録の形の検査。種類が決まったものの 1 つで、キーが空でなく 512 バイト以内であること
pub fn validate_records(records: &[Record]) -> Result<(), ApiError> {
    if records.iter().any(|c| !KINDS.contains(&c.kind.as_str()) || c.key.is_empty() || c.key.len() > 512) {
        return Err(ApiError::bad_request("invalid_record", "同期する記録の形が正しくありません"));
    }
    Ok(())
}

// バックアップから、記録をまとめて戻す。ふだんの同期と同じ「新しい操作が勝つ」やり方で足し合わせるので、
// 今ある記録を消さず、同じバックアップを何度戻しても同じ結果になる。通し番号は新しく付くので、端末は次の同期で受け取る
pub fn restore_records(connection: &mut Connection, records: Vec<Record>) -> Result<usize, ApiError> {
    let total = records.len();
    for chunk in records.chunks(MAX_CHANGES) {
        exchange(connection, SyncRequest { since: i64::MAX, changes: chunk.to_vec() })?;
    }
    Ok(total)
}

// 書き出し用。通し番号の順に、外した記録（値が null のもの）も含めて、すべて読む
pub fn all_records(connection: &Connection) -> Result<Vec<Record>, ApiError> {
    let mut statement = connection
        .prepare("SELECT kind, key, value, updated_at FROM listening_sync ORDER BY seq")
        .map_err(failed)?;
    let rows = statement.query_map([], read_record).map_err(failed)?;
    rows.collect::<rusqlite::Result<Vec<_>>>().map_err(failed)
}

pub fn exchange(connection: &mut Connection, request: SyncRequest) -> Result<SyncResponse, ApiError> {
    if request.since < 0 || request.changes.len() > MAX_CHANGES {
        return Err(ApiError::bad_request("invalid_sync", "同期の指定が正しくありません"));
    }
    validate_records(&request.changes)?;
    // 通し番号が重ならないように、書き込みの権利を先に取る
    let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate).map_err(failed)?;
    let mut seq: i64 = transaction
        .query_row("SELECT COALESCE(MAX(seq), 0) FROM listening_sync", [], |row| row.get(0))
        .map_err(failed)?;
    let mut kept = Vec::new(); // 受け取らなかった記録。端末に今の値を返す
    for change in &request.changes {
        let current = find(&transaction, &change.kind, &change.key).map_err(failed)?;
        let next = merged(current.as_ref(), change);
        let stored = next.as_ref().or(current.as_ref());
        if stored.is_some_and(|record| record.value != change.value) {
            kept.push((change.kind.clone(), change.key.clone()));
        }
        if let Some(next) = next {
            seq += 1;
            transaction
                .execute(
                    "INSERT INTO listening_sync(kind, key, value, updated_at, seq) VALUES (?1, ?2, ?3, ?4, ?5)
                     ON CONFLICT(kind, key) DO UPDATE SET value = ?3, updated_at = ?4, seq = ?5",
                    params![next.kind, next.key, next.value.map(|v| v.to_string()), next.at, seq],
                )
                .map_err(failed)?;
        }
    }
    let (mut changes, last) = {
        let mut statement = transaction
            .prepare("SELECT kind, key, value, updated_at, seq FROM listening_sync WHERE seq > ?1 ORDER BY seq LIMIT ?2")
            .map_err(failed)?;
        let rows = statement
            .query_map(params![request.since, PAGE], |row| Ok((read_record(row)?, row.get::<_, i64>(4)?)))
            .map_err(failed)?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(failed)?;
        let last = rows.last().map(|(_, seq)| *seq);
        (rows.into_iter().map(|(record, _)| record).collect::<Vec<_>>(), last)
    };
    let more = changes.len() as i64 == PAGE;
    for (kind, key) in kept {
        if changes.iter().any(|c| c.kind == kind && c.key == key) {
            continue;
        }
        if let Some(record) = find(&transaction, &kind, &key).map_err(failed)? {
            changes.push(record);
        }
    }
    transaction.commit().map_err(failed)?;
    Ok(SyncResponse { seq: if more { last.unwrap_or(seq) } else { seq }, more, changes })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn db() -> (tempfile::TempDir, Connection) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("catalog.sqlite");
        database::initialize(&path).unwrap();
        let connection = database::open(&path).unwrap();
        (dir, connection)
    }

    fn record(kind: &str, key: &str, value: Option<Value>, at: i64) -> Record {
        Record { kind: kind.into(), key: key.into(), value, at }
    }

    fn send(connection: &mut Connection, since: i64, changes: Vec<Record>) -> SyncResponse {
        exchange(connection, SyncRequest { since, changes }).unwrap()
    }

    #[test]
    fn 新しい操作が勝ち_古い操作を送った端末には今の値が返る() {
        let (_dir, mut c) = db();
        let added = record("like", "id:a", Some(json!({"id": "a"})), 100);
        let first = send(&mut c, 0, vec![added]);
        assert_eq!(first.seq, 1);
        let removed = record("like", "id:a", None, 200);
        let second = send(&mut c, first.seq, vec![removed.clone()]);
        assert_eq!(second.changes, vec![removed.clone()]);
        // 別の端末が、外す前の状態を後から送ってくる
        let stale = send(&mut c, second.seq, vec![record("like", "id:a", Some(json!({"id": "a"})), 0)]);
        assert_eq!(stale.changes, vec![removed]);
        assert_eq!(stale.seq, second.seq);
    }

    #[test]
    fn 聴いた印は一度付いたら外れない() {
        let (_dir, mut c) = db();
        send(&mut c, 0, vec![record("listen", "x", Some(json!({"counted": true})), 10)]);
        let after = send(&mut c, 0, vec![record("listen", "x", Some(json!({"counted": false})), 20)]);
        assert_eq!(after.changes[0].value, Some(json!({"counted": true})));
    }

    #[test]
    fn 続きは分けて返し_知らない種類は断る() {
        let (_dir, mut c) = db();
        for chunk in 0..3 {
            let changes = (0..1000).map(|i| record("listen", &format!("{chunk}-{i}"), Some(json!({})), 1)).collect();
            send(&mut c, 0, changes);
        }
        let first = send(&mut c, 0, vec![]);
        assert!(first.more);
        assert_eq!((first.changes.len(), first.seq), (2000, 2000));
        let rest = send(&mut c, first.seq, vec![]);
        assert!(!rest.more);
        assert_eq!((rest.changes.len(), rest.seq), (1000, 3000));
        assert!(exchange(&mut c, SyncRequest { since: 0, changes: vec![record("other", "k", None, 1)] }).is_err());
    }
}
