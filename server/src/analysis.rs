//! 曲の解析結果（音量・拍・帯域ごとの強さ・盛り上がりの位置）の置き場所。
//!
//! 解析は、サーバーが裏で全曲に対して前もって行う（`spawn_worker`。計算は `analyzer.rs`）。
//! 曲をまるごと読んで計算するので、細い回線の端末でやると時間がかかる。サーバーなら曲を手元の回線で読めるうえ、
//! 一度やれば全部の端末で使い回せる。端末は、小さな結果だけを受け取って使う。
//! サーバーの解析がまだ追いついていない曲は、端末が解析して `PUT` で置いてもよい（同じ形式）。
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
use std::collections::HashMap;
use std::io::Read;
use std::path::Path;
use std::time::{Duration, Instant};
use tokio::io::AsyncWriteExt;

use crate::analyzer::{self, ANALYSIS_VERSION, MAX_SECONDS, SAMPLE_RATE};
use crate::{api::AppState, database, error::ApiError, transcode};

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

// ===== 裏で全曲を解析する =====

/// 1 曲解析するごとの休み（サーバーの負担を抑える）
const PAUSE: Duration = Duration::from_millis(500);
/// 解析する曲が無くなったら、次に探し直すまでの間（新しく入った曲を拾うため）
const IDLE: Duration = Duration::from_secs(10 * 60);
/// 解析できなかった曲を、もう一度試すまでの間
const RETRY_AFTER: Duration = Duration::from_secs(6 * 60 * 60);
/// 曲を Qi Drive から取ってくるのを待つ上限
const FETCH_TIMEOUT: Duration = Duration::from_secs(10 * 60);

/// 解析する曲
struct Target {
    id: String,
    source_path: String,
    /// 解析を始めたときの音源の目印（途中で音源が変わったら、結果を置かない）
    stamp: String,
}

/// サーバーの起動時に呼ぶ。裏で、まだ解析していない曲を 1 曲ずつ解析して置いていく。
/// ffmpeg が無いサーバーでは何もしない（端末が解析して置く）。
pub fn spawn_worker(state: AppState) {
    tokio::spawn(async move {
        if !ffmpeg_available().await {
            eprintln!("ffmpeg が無いので、曲の解析は端末に任せます");
            return;
        }
        eprintln!("曲の解析を裏で進めます");
        run_worker(state).await;
    });
}

async fn ffmpeg_available() -> bool {
    tokio::process::Command::new(transcode::ffmpeg_command())
        .arg("-version")
        .output()
        .await
        .map(|out| out.status.success())
        .unwrap_or(false)
}

async fn run_worker(state: AppState) {
    let mut failed: HashMap<String, Instant> = HashMap::new();
    let mut cursor = String::new();
    loop {
        let path = state.database_path.clone();
        let after = cursor.clone();
        let next = tokio::task::spawn_blocking(move || next_target(&path, &after, ANALYSIS_VERSION)).await;
        match next {
            Ok(Ok(Some(target))) => {
                cursor = target.id.clone();
                if failed.get(&target.id).is_some_and(|retry_at| *retry_at > Instant::now()) {
                    continue;
                }
                match analyze_track(&state, &target).await {
                    Ok(()) => {}
                    Err(message) => {
                        eprintln!("曲の解析を飛ばしました（{}）: {message}", target.id);
                        failed.insert(target.id, Instant::now() + RETRY_AFTER);
                    }
                }
                tokio::time::sleep(PAUSE).await;
            }
            Ok(Ok(None)) => {
                cursor.clear();
                failed.retain(|_, retry_at| *retry_at > Instant::now());
                tokio::time::sleep(IDLE).await;
            }
            Ok(Err(e)) => {
                eprintln!("解析する曲を探せません: {e:?}");
                tokio::time::sleep(IDLE).await;
            }
            Err(e) => {
                eprintln!("解析する曲の検索が中断されました: {e}");
                tokio::time::sleep(IDLE).await;
            }
        }
    }
}

/// `after` より後の ID で、今の音源・今のやり方の結果がまだ無い曲を 1 つ返す（長すぎる曲と、参照切れの曲は除く）。
fn next_target(path: &Path, after: &str, version: u32) -> Result<Option<Target>, ApiError> {
    let connection = database::open(path)?;
    connection
        .query_row(
            "SELECT t.id, t.source_path, COALESCE(t.content_hash, 'id:' || t.id)
             FROM tracks t
             LEFT JOIN track_analysis a
               ON a.track_id = t.id AND a.stamp = COALESCE(t.content_hash, 'id:' || t.id) AND a.version = ?1
             WHERE a.track_id IS NULL AND t.source_missing = 0 AND COALESCE(t.duration_ms, 0) <= ?2 AND t.id > ?3
             ORDER BY t.id LIMIT 1",
            params![version, (MAX_SECONDS * 1000.0) as i64, after],
            |row| Ok(Target { id: row.get(0)?, source_path: row.get(1)?, stamp: row.get(2)? }),
        )
        .optional()
        .map_err(|e| ApiError::internal(format!("解析する曲を探せません: {e}")))
}

/// 1 曲を解析して置く。無音の曲など、解析しない曲は置かずに Ok を返す（端末も同じ曲を解析しない）。
async fn analyze_track(state: &AppState, target: &Target) -> Result<(), String> {
    let dir = state
        .database_path
        .parent()
        .map(|dir| dir.join("transcode"))
        .unwrap_or_else(|| "transcode".into());
    tokio::fs::create_dir_all(&dir).await.map_err(|e| format!("一時ファイルの置き場所を作れません: {e}"))?;
    // 元の音声は、変換と同じ置き場所の一時ファイルに取ってくる（終われば消える。止まって残っても、変換側が古いものを片付ける）
    let source = tempfile::Builder::new()
        .prefix(".source-analysis-")
        .tempfile_in(&dir)
        .map_err(|e| format!("一時ファイルを作れません: {e}"))?;
    tokio::time::timeout(FETCH_TIMEOUT, fetch_source(state, &target.source_path, source.path()))
        .await
        .map_err(|_| "Qi Drive からの取得が時間切れになりました".to_owned())??;
    let input = source.path().to_path_buf();
    let json = tokio::task::spawn_blocking(move || analyze_file(&input))
        .await
        .map_err(|e| format!("解析が中断されました: {e}"))??;
    let Some(json) = json else {
        return Ok(()); // 解析しない曲
    };
    let path = state.database_path.clone();
    let (id, stamp) = (target.id.clone(), target.stamp.clone());
    tokio::task::spawn_blocking(move || {
        let connection = database::open(&path).map_err(|e| format!("{e:?}"))?;
        // 解析している間に音源が差し替わっていたら、古い音源の結果は置かない
        if stamp_of(&connection, &id).ok().flatten().as_deref() != Some(stamp.as_str()) {
            return Ok(());
        }
        save(&connection, &id, ANALYSIS_VERSION, json.as_bytes()).map(|_| ()).map_err(|e| format!("{e:?}"))
    })
    .await
    .map_err(|e| format!("解析結果の保存が中断されました: {e}"))?
}

async fn fetch_source(state: &AppState, source_path: &str, to: &Path) -> Result<(), String> {
    let url = format!("{}/api/v1/content", state.qi_drive_url.trim_end_matches('/'));
    let mut upstream = state
        .http
        .get(url)
        .header(header::ACCEPT_ENCODING, "identity")
        .query(&[("path", source_path)])
        .send()
        .await
        .map_err(|e| format!("Qi Drive に接続できません: {e}"))?;
    if !upstream.status().is_success() {
        return Err(format!("Qi Drive から音声を取得できません（HTTP {}）", upstream.status()));
    }
    let mut file = tokio::fs::File::create(to).await.map_err(|e| format!("一時ファイルに書けません: {e}"))?;
    while let Some(chunk) = upstream.chunk().await.map_err(|e| format!("音声の受信に失敗しました: {e}"))? {
        file.write_all(&chunk).await.map_err(|e| format!("一時ファイルに書けません: {e}"))?;
    }
    file.flush().await.map_err(|e| format!("一時ファイルに書けません: {e}"))
}

/// 音声ファイルを解析して、画面側が読める JSON の文字列にする。解析しない曲（長すぎる・無音）は None
fn analyze_file(input: &Path) -> Result<Option<String>, String> {
    let channels = decode_pcm(input)?;
    let length = channels.first().map_or(0, |c| c.len());
    // 長すぎる曲は、画面側と同じく解析しない（15 分より長い）
    if length as f64 / SAMPLE_RATE as f64 > MAX_SECONDS {
        return Ok(None);
    }
    Ok(analyzer::measure_audio(&channels, SAMPLE_RATE).map(|profile| profile.to_json().to_string()))
}

/// ffmpeg で、解析用の音（24 kHz・モノラルかステレオの f32）に読み替える。チャンネルごとの標本の並びを返す。
/// 画面側の解析と同じく、元のチャンネル数を保つ（モノラルはモノラル）。
fn decode_pcm(input: &Path) -> Result<Vec<Vec<f32>>, String> {
    let mut child = std::process::Command::new(transcode::ffmpeg_command())
        .args(["-nostdin", "-hide_banner", "-loglevel", "error", "-i"])
        .arg(input)
        .args(["-vn", "-map", "0:a:0", "-t", &format!("{}", MAX_SECONDS as u32 + 5)])
        .args(["-af", &format!("aformat=sample_rates={SAMPLE_RATE}:channel_layouts=mono|stereo")])
        .args(["-c:a", "pcm_f32le", "-map_metadata", "-1", "-f", "wav", "-"])
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .map_err(|e| format!("ffmpeg を起動できません: {e}"))?;
    let mut data = Vec::new();
    if let Some(stdout) = child.stdout.as_mut() {
        stdout.read_to_end(&mut data).map_err(|e| format!("ffmpeg の出力を読めません: {e}"))?;
    }
    let out = child.wait_with_output().map_err(|e| format!("ffmpeg を待てません: {e}"))?;
    if !out.status.success() {
        return Err(format!("音声を読み替えられません: {}", String::from_utf8_lossy(&out.stderr).trim()));
    }
    parse_wav_f32(&data)
}

/// 32 ビット浮動小数の WAV から、チャンネルごとの標本を取り出す。
/// ffmpeg がパイプに書く WAV は、データの大きさが未確定（0 や最大値）なので、`data` 以降を最後まで読む。
fn parse_wav_f32(bytes: &[u8]) -> Result<Vec<Vec<f32>>, String> {
    if bytes.len() < 12 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return Err("WAV の形式ではありません".to_owned());
    }
    let mut channels = 0usize;
    let mut position = 12;
    while position + 8 <= bytes.len() {
        let id = &bytes[position..position + 4];
        let size = u32::from_le_bytes([bytes[position + 4], bytes[position + 5], bytes[position + 6], bytes[position + 7]]) as usize;
        let body = position + 8;
        if id == b"fmt " && body + 16 <= bytes.len() {
            channels = u16::from_le_bytes([bytes[body + 2], bytes[body + 3]]) as usize;
            let bits = u16::from_le_bytes([bytes[body + 14], bytes[body + 15]]);
            if bits != 32 {
                return Err(format!("想定しない WAV です（{bits} ビット）"));
            }
        } else if id == b"data" {
            if channels == 0 {
                return Err("WAV にチャンネル数がありません".to_owned());
            }
            let samples = &bytes[body..];
            let frames = samples.len() / 4 / channels;
            let mut out = vec![Vec::with_capacity(frames); channels];
            for frame in 0..frames {
                for (channel, column) in out.iter_mut().enumerate() {
                    let at = (frame * channels + channel) * 4;
                    column.push(f32::from_le_bytes([samples[at], samples[at + 1], samples[at + 2], samples[at + 3]]));
                }
            }
            return Ok(out);
        }
        position = body + size + (size & 1);
    }
    Err("WAV に音声のデータがありません".to_owned())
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

    #[test]
    fn パイプに書かれた_wav_から標本を取り出せる() {
        // fmt（ステレオ・32 ビット）→ LIST（読み飛ばす）→ data（大きさは未確定の最大値）の順
        let mut wav = b"RIFF\xff\xff\xff\xffWAVE".to_vec();
        wav.extend(b"fmt \x10\x00\x00\x00\x03\x00\x02\x00\xc0\x5d\x00\x00\x00\x77\x01\x00\x08\x00\x20\x00");
        wav.extend(b"LIST\x03\x00\x00\x00abc\x00"); // 奇数の大きさは 1 つ詰める
        wav.extend(b"data\xff\xff\xff\xff");
        for v in [0.5f32, -0.5, 0.25, -0.25] {
            wav.extend(v.to_le_bytes());
        }
        let channels = parse_wav_f32(&wav).unwrap();
        assert_eq!(channels, vec![vec![0.5, 0.25], vec![-0.5, -0.25]]);
        assert!(parse_wav_f32(b"nope").is_err());
    }

    #[test]
    fn まだ解析していない曲だけを_id_順に探す() {
        let (dir, c) = db();
        c.execute("INSERT INTO tracks(id, source_path, duration_ms, format, file_size) VALUES ('b', 'music/b.flac', 1000, 'flac', 10)", []).unwrap();
        c.execute("INSERT INTO tracks(id, source_path, duration_ms, format, file_size) VALUES ('long', 'music/l.flac', 99999999, 'flac', 10)", []).unwrap();
        let path = dir.path().join("catalog.sqlite");
        assert_eq!(next_target(&path, "", 1).unwrap().unwrap().id, "a");
        // 解析できたら次の曲へ。解析のやり方の番号が変わったら、また対象になる
        save(&c, "a", 1, b"{}").unwrap();
        assert_eq!(next_target(&path, "", 1).unwrap().unwrap().id, "b");
        assert_eq!(next_target(&path, "", 2).unwrap().unwrap().id, "a");
        // 途中から探せる。長すぎる曲は対象にしない
        assert_eq!(next_target(&path, "b", 1).unwrap().map(|t| t.id), None);
        // 参照切れの曲は対象にしない
        c.execute("UPDATE tracks SET source_missing = 1 WHERE id = 'b'", []).unwrap();
        assert!(next_target(&path, "", 1).unwrap().is_none());
    }

    #[test]
    fn ffmpeg_があれば実際の音声を解析できる() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("tone.wav");
        let made = std::process::Command::new(transcode::ffmpeg_command())
            .args(["-nostdin", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=12", "-ac", "2"])
            .arg(&file)
            .output();
        if !made.map(|o| o.status.success()).unwrap_or(false) {
            eprintln!("ffmpeg が無いので、このテストは飛ばします");
            return;
        }
        let json: serde_json::Value = serde_json::from_str(&analyze_file(&file).unwrap().unwrap()).unwrap();
        assert!(json["levelDb"].as_f64().unwrap() > -30.0);
        assert!(json["motion"]["spectrum"].as_str().unwrap().len() > 100);
    }
}
