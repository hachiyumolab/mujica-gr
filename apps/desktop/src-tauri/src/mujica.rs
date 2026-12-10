// Mujica API との通信（Desktop の Rust 側）。
// webview から直接呼ぶと CORS で弾かれるため、ここを経由する。
// Tauri に依存しない部分だけを置き、コマンドの受け口は lib.rs に書く（この部分だけ単独で検査できるように）。

use serde_json::Value;
use std::time::Duration;

/// 一覧や確認の通信の上限。
const SHORT_TIMEOUT: Duration = Duration::from_secs(30);
/// タグの読み取りを含む登録の上限（大きなファイルを読むため長めにする）。
const REGISTER_TIMEOUT: Duration = Duration::from_secs(300);
/// サーバーのバックアップの書き出し・復元の上限（履歴が多いと、サーバーの処理に時間がかかる）。
const BACKUP_TIMEOUT: Duration = Duration::from_secs(600);
/// 大きな中身を読むときの、つながるまでの上限と、届かないまま止まっている時間の上限。
/// 全体の時間では切らない（細い回線で大きな曲を読むと、届き続けていても時間切れになるため）
const STALL_CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
const STALL_READ_TIMEOUT: Duration = Duration::from_secs(30);

/// 接続先（基底 URL）に API の経路とクエリを付けた URL を作る。
/// 接続先は `http` か `https` のみ受け付け、末尾の `/` は取り除く。
pub fn build_url(base: &str, route: &str, query: &[(&str, &str)]) -> Result<reqwest::Url, String> {
    let base = base.trim().trim_end_matches('/');
    if !(base.starts_with("http://") || base.starts_with("https://")) {
        return Err("接続先は http:// か https:// で始まる URL を指定してください".to_string());
    }
    let mut url = reqwest::Url::parse(&format!("{base}{route}"))
        .map_err(|e| format!("接続先の URL が正しくありません: {e}"))?;
    if !query.is_empty() {
        url.query_pairs_mut().extend_pairs(query.iter().copied());
    }
    Ok(url)
}

/// 応答のエラー本文（`{"error":{"code","message"}}`）から、利用者向けの文を作る。
/// 本文がその形でなければ、HTTP の状態だけを伝える。
pub fn error_message(status: reqwest::StatusCode, body: &Value) -> String {
    match (
        body.pointer("/error/message").and_then(Value::as_str),
        body.pointer("/error/code").and_then(Value::as_str),
    ) {
        (Some(message), Some(code)) => format!("{message}（{code}）"),
        (Some(message), None) => message.to_string(),
        _ => format!("Mujica API の応答が失敗しました（HTTP {status}）"),
    }
}

/// 応答を JSON として読み、成功なら値を、失敗なら利用者向けの文を返す。
/// 本文が途中で切れた・時間切れになった・壊れていたときは、成功の状態でも失敗にする
/// （空の値を成功として返すと、プレイリストが黙って空に見える、接続テストが通って見える、などが起きる）。
/// 本文の無い成功（204 や空の本文）だけは、空の値（null）で成功にする。
async fn read_json(response: reqwest::Response) -> Result<Value, String> {
    let status = response.status();
    let bytes = match response.bytes().await {
        Ok(bytes) => bytes,
        Err(e) if status.is_success() => return Err(transport_error(e)),
        Err(_) => return Err(error_message(status, &Value::Null)),
    };
    parse_body(status, &bytes)
}

/// 受け取った本文を、応答の状態と合わせて結果にする（read_json の判断の部分。テストのため分けている）
fn parse_body(status: reqwest::StatusCode, bytes: &[u8]) -> Result<Value, String> {
    let parsed = if bytes.iter().all(u8::is_ascii_whitespace) {
        Ok(Value::Null)
    } else {
        serde_json::from_slice::<Value>(bytes)
    };
    match (status.is_success(), parsed) {
        (true, Ok(body)) => Ok(body),
        (true, Err(_)) => Err(format!("Mujica API の応答を読めませんでした（HTTP {status}）")),
        (false, Ok(body)) => Err(error_message(status, &body)),
        (false, Err(_)) => Err(error_message(status, &Value::Null)),
    }
}

fn client(timeout: Duration) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(timeout)
        .build()
        .map_err(|e| format!("通信の準備に失敗しました: {e}"))
}

/// 大きな中身を読むための通信。止まったら切り、届き続けている間は待つ
fn streaming_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .connect_timeout(STALL_CONNECT_TIMEOUT)
        .read_timeout(STALL_READ_TIMEOUT)
        .build()
        .map_err(|e| format!("通信の準備に失敗しました: {e}"))
}

fn transport_error(e: reqwest::Error) -> String {
    format!("Mujica API に接続できません: {e}")
}

/// お気に入り・スター付き・再生の記録の同期（`POST /api/v1/sync/listening`）。中身は画面側が組み立てる。
pub async fn sync_listening(base: &str, body: &Value) -> Result<Value, String> {
    let url = build_url(base, "/api/v1/sync/listening", &[])?;
    let response = client(SHORT_TIMEOUT)?.post(url).json(body).send().await.map_err(transport_error)?;
    read_json(response).await
}

/// ゲームの記録の同期（`POST /api/v1/sync/game`）。中身は画面側が組み立てる。
pub async fn sync_game(base: &str, body: &Value) -> Result<Value, String> {
    let url = build_url(base, "/api/v1/sync/game", &[])?;
    let response = client(SHORT_TIMEOUT)?.post(url).json(body).send().await.map_err(transport_error)?;
    read_json(response).await
}

/// パスフレーズを渡すヘッダー（サーバーと同じ名前）。値は、画面が base64 にしたものを、そのまま転送する。
/// URL に載せるとアクセスの記録に残るので、ヘッダーで渡す。
const PASSPHRASE_HEADER: &str = "x-mujica-passphrase";

/// サーバーのバックアップの書き出し（`GET /api/v1/backup`）。本文を、そのまま文字列で返す。保存は画面が行う。
/// パスフレーズ（base64）があれば、サーバーが暗号化して返す。
pub async fn backup_download(base: &str, passphrase: Option<&str>) -> Result<String, String> {
    let url = build_url(base, "/api/v1/backup", &[])?;
    let mut request = client(BACKUP_TIMEOUT)?.get(url);
    if let Some(passphrase) = passphrase {
        request = request.header(PASSPHRASE_HEADER, passphrase);
    }
    let response = request.send().await.map_err(transport_error)?;
    let status = response.status();
    if !status.is_success() {
        let body: Value = response.json().await.unwrap_or(Value::Null);
        return Err(error_message(status, &body));
    }
    response.text().await.map_err(transport_error)
}

/// バックアップの復元（`POST /api/v1/backup/restore`）。`dry_run` が true なら、何も書き込まず、結果だけを返す。
/// 暗号化されたバックアップには、パスフレーズ（base64）を付ける。
pub async fn backup_restore(base: &str, json: String, dry_run: bool, passphrase: Option<&str>) -> Result<Value, String> {
    let url = build_url(base, "/api/v1/backup/restore", &[("dry_run", if dry_run { "true" } else { "false" })])?;
    let mut request = client(BACKUP_TIMEOUT)?.post(url).header("content-type", "application/json").body(json);
    if let Some(passphrase) = passphrase {
        request = request.header(PASSPHRASE_HEADER, passphrase);
    }
    let response = request.send().await.map_err(transport_error)?;
    read_json(response).await
}

/// 疎通確認（`GET /api/v1/health`）。
pub async fn health(base: &str) -> Result<Value, String> {
    let url = build_url(base, "/api/v1/health", &[])?;
    let response = client(SHORT_TIMEOUT)?.get(url).send().await.map_err(transport_error)?;
    read_json(response).await
}

/// 音楽フォルダの中のフォルダ一覧（`GET /api/v1/source/files?path=`）。
/// 応答は サーバーの `{path, entries}` をそのまま返す。
pub async fn list_folder(base: &str, path: &str) -> Result<Value, String> {
    let url = build_url(base, "/api/v1/source/files", &[("path", path)])?;
    let response = client(SHORT_TIMEOUT)?.get(url).send().await.map_err(transport_error)?;
    read_json(response).await
}

/// ライブラリの曲一覧（`GET /api/v1/library/tracks?q=&limit=&offset=`）。
/// 検索語が空なら `q` は付けない。応答は `{items, total, limit, offset}` をそのまま返す。
pub async fn list_tracks(base: &str, q: &str, limit: u32, offset: u64) -> Result<Value, String> {
    let limit = limit.to_string();
    let offset = offset.to_string();
    let search = q.trim();
    let mut query: Vec<(&str, &str)> = vec![("limit", limit.as_str()), ("offset", offset.as_str())];
    if !search.is_empty() {
        query.push(("q", search));
    }
    let url = build_url(base, "/api/v1/library/tracks", &query)?;
    let response = client(SHORT_TIMEOUT)?.get(url).send().await.map_err(transport_error)?;
    read_json(response).await
}

/// プレイリストの一覧（`GET /api/v1/playlists`）。応答は各プレイリストの `track_ids` を含む配列。
pub async fn list_playlists(base: &str) -> Result<Value, String> {
    let url = build_url(base, "/api/v1/playlists", &[])?;
    let response = client(SHORT_TIMEOUT)?.get(url).send().await.map_err(transport_error)?;
    read_json(response).await
}

/// 同期の一覧（`GET /api/v1/sync/manifest`）。サーバーの曲（内容のハッシュつき）とプレイリストをまとめて返す。
pub async fn sync_manifest(base: &str) -> Result<Value, String> {
    // サーバーはページ単位で返すので、next_after が無くなるまで続けて読み、一つにまとめる
    let http = client(SHORT_TIMEOUT)?;
    let mut pages: Vec<Value> = Vec::new();
    let mut after: Option<String> = None;
    loop {
        let mut query: Vec<(&str, &str)> = vec![("limit", "1000")];
        if let Some(cursor) = after.as_deref() {
            query.push(("after", cursor));
        }
        let url = build_url(base, "/api/v1/sync/manifest", &query)?;
        let response = http.get(url).send().await.map_err(transport_error)?;
        let page = read_json(response).await?;
        after = page
            .get("next_after")
            .and_then(Value::as_str)
            .map(str::to_owned);
        pages.push(page);
        if after.is_none() {
            break;
        }
    }
    Ok(merge_manifest_pages(&pages))
}

/// ページごとの同期の一覧を一つにまとめる。曲は順に連結し、プレイリストは最初のページのものを使う
/// （サーバーはプレイリストを最初のページにだけ入れるため）。
pub fn merge_manifest_pages(pages: &[Value]) -> Value {
    let mut tracks: Vec<Value> = Vec::new();
    let mut playlists = Value::Array(Vec::new());
    for (index, page) in pages.iter().enumerate() {
        if let Some(items) = page.get("tracks").and_then(Value::as_array) {
            tracks.extend(items.iter().cloned());
        }
        if index == 0 {
            if let Some(lists) = page.get("playlists") {
                playlists = lists.clone();
            }
        }
    }
    serde_json::json!({ "tracks": tracks, "playlists": playlists })
}

/// 取り込みジョブの操作名を確かめる。使えるのは 3 つだけ（経路に入るので、それ以外は拒否する）。
fn checked_import_action(action: &str) -> Result<&str, String> {
    match action {
        "cancel" | "resume" | "retry-failures" => Ok(action),
        _ => Err("この操作は使えません".to_string()),
    }
}

/// 経路に入れる ID を確かめる。英数字・`-`・`_` だけを受け付け、それ以外は経路を壊すので拒否する。
pub(crate) fn checked_id(id: &str) -> Result<&str, String> {
    if !id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        Ok(id)
    } else {
        Err("プレイリストの ID が正しくありません".to_string())
    }
}

/// プレイリストを作る（`POST /api/v1/playlists` に `{"name"}`）。応答は作られたプレイリスト。
pub async fn create_playlist(base: &str, name: &str) -> Result<Value, String> {
    let url = build_url(base, "/api/v1/playlists", &[])?;
    let response = client(SHORT_TIMEOUT)?
        .post(url)
        .json(&serde_json::json!({ "name": name }))
        .send()
        .await
        .map_err(transport_error)?;
    read_json(response).await
}

/// プレイリストの曲を、指定の並びに置き換える（`PUT /api/v1/playlists/{id}/tracks`）。
pub async fn replace_playlist_tracks(base: &str, id: &str, track_ids: &[String]) -> Result<Value, String> {
    let route = format!("/api/v1/playlists/{}/tracks", checked_id(id)?);
    let url = build_url(base, &route, &[])?;
    let response = client(SHORT_TIMEOUT)?
        .put(url)
        .json(&serde_json::json!({ "track_ids": track_ids }))
        .send()
        .await
        .map_err(transport_error)?;
    read_json(response).await
}

/// プレイリストの名前を変える（`PATCH /api/v1/playlists/{id}` に `{"name"}`）。
pub async fn rename_playlist(base: &str, id: &str, name: &str) -> Result<Value, String> {
    let route = format!("/api/v1/playlists/{}", checked_id(id)?);
    let url = build_url(base, &route, &[])?;
    let response = client(SHORT_TIMEOUT)?
        .patch(url)
        .json(&serde_json::json!({ "name": name }))
        .send()
        .await
        .map_err(transport_error)?;
    read_json(response).await
}

/// プレイリストの並び順を変える（`PUT /api/v1/playlists/order` に `{"ids"}`）。成功時の本文は無い（204）。
pub async fn reorder_playlists(base: &str, ids: &[String]) -> Result<Value, String> {
    for id in ids {
        checked_id(id)?;
    }
    let url = build_url(base, "/api/v1/playlists/order", &[])?;
    let response = client(SHORT_TIMEOUT)?
        .put(url)
        .json(&serde_json::json!({ "ids": ids }))
        .send()
        .await
        .map_err(transport_error)?;
    read_json(response).await
}

/// 曲をライブラリから外す（`DELETE /api/v1/library/tracks/{id}`）。音楽フォルダの実ファイルは消えない。
/// 成功時の本文は無い（204）。
pub async fn remove_track(base: &str, id: &str) -> Result<Value, String> {
    let route = format!("/api/v1/library/tracks/{}", checked_id(id)?);
    let url = build_url(base, &route, &[])?;
    let response = client(SHORT_TIMEOUT)?.delete(url).send().await.map_err(transport_error)?;
    read_json(response).await
}

/// 曲のタグと音声特性を、音楽フォルダのファイルから読み直す（`POST /api/v1/library/tracks/{id}/rescan`）。
pub async fn rescan_track(base: &str, id: &str) -> Result<Value, String> {
    let route = format!("/api/v1/library/tracks/{}/rescan", checked_id(id)?);
    let url = build_url(base, &route, &[])?;
    let response = client(REGISTER_TIMEOUT)?.post(url).send().await.map_err(transport_error)?;
    read_json(response).await
}

/// 参照切れの曲について、移動先の候補を探す（`GET .../relink-candidates`）。
pub async fn relink_candidates(base: &str, id: &str) -> Result<Value, String> {
    let route = format!("/api/v1/library/tracks/{}/relink-candidates", checked_id(id)?);
    let url = build_url(base, &route, &[])?;
    let response = client(REGISTER_TIMEOUT)?.get(url).send().await.map_err(transport_error)?;
    read_json(response).await
}

/// 曲の参照先を、選んだ移動先のパスに直す（`POST .../relink` に `{"path"}`）。曲 ID は変わらない。
pub async fn relink_track(base: &str, id: &str, path: &str) -> Result<Value, String> {
    let route = format!("/api/v1/library/tracks/{}/relink", checked_id(id)?);
    let url = build_url(base, &route, &[])?;
    let response = client(REGISTER_TIMEOUT)?
        .post(url)
        .json(&serde_json::json!({ "path": path }))
        .send()
        .await
        .map_err(transport_error)?;
    read_json(response).await
}

/// フォルダの取り込み、または登録済みの曲のタグの読み直しを始める。
pub async fn start_import_job(base: &str, path: &str, rescan: bool) -> Result<Value, String> {
    let route = if rescan { "/api/v1/rescan-jobs" } else { "/api/v1/import-jobs" };
    let url = build_url(base, route, &[])?;
    let response = client(SHORT_TIMEOUT)?
        .post(url)
        .json(&serde_json::json!({ "path": path }))
        .send()
        .await
        .map_err(transport_error)?;
    read_json(response).await
}

/// 取り込みジョブの一覧（`GET /api/v1/import-jobs`）。
pub async fn list_import_jobs(base: &str) -> Result<Value, String> {
    let url = build_url(base, "/api/v1/import-jobs", &[])?;
    let response = client(SHORT_TIMEOUT)?.get(url).send().await.map_err(transport_error)?;
    read_json(response).await
}

/// ジョブへの操作。使えるのは停止（cancel）・再開（resume）・失敗分の再試行（retry-failures）だけ。
pub async fn import_job_action(base: &str, id: &str, action: &str) -> Result<Value, String> {
    let action = checked_import_action(action)?;
    let route = format!("/api/v1/import-jobs/{}/{}", checked_id(id)?, action);
    let url = build_url(base, &route, &[])?;
    let response = client(SHORT_TIMEOUT)?.post(url).send().await.map_err(transport_error)?;
    read_json(response).await
}

/// 音声の Content-Type から、保存するときの拡張子を決める（<audio> が再生できる形に寄せる）。
/// 分からないものは `bin` にする（再生できないことがあるが、保存は残る）。
pub fn extension_for(content_type: Option<&str>) -> &'static str {
    let mime = content_type
        .unwrap_or("")
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    match mime.as_str() {
        "audio/flac" | "audio/x-flac" => "flac",
        "audio/mpeg" | "audio/mp3" => "mp3",
        "audio/mp4" | "audio/x-m4a" | "audio/aac" => "m4a",
        "audio/ogg" => "ogg",
        "audio/wav" | "audio/x-wav" | "audio/wave" => "wav",
        _ => "bin",
    }
}

/// 端末の保存（`dir`）から、曲 ID に対応するファイルを消す。同じ曲の古い保存（別の拡張子）も消す。
/// 保存の途中の `.part` も対象に含める。
pub fn remove_offline_files(dir: &std::path::Path, id: &str) -> Result<(), String> {
    let entries = match std::fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(_) => return Ok(()), // 保存先が無ければ消すものも無い
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.split('.').next() == Some(id) {
            std::fs::remove_file(entry.path()).map_err(|e| format!("保存を消せません: {e}"))?;
        }
    }
    Ok(())
}

/// 端末に保存済みの曲（曲 ID → ファイルのパス）。途中の `.part` は含めない。
pub fn offline_files(dir: &std::path::Path) -> Result<serde_json::Map<String, Value>, String> {
    let mut found = serde_json::Map::new();
    let entries = match std::fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(_) => return Ok(found),
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.ends_with(".part") || name == OFFLINE_INDEX {
            continue;
        }
        if let Some(id) = name.split('.').next().filter(|s| !s.is_empty()) {
            found.insert(id.to_string(), Value::String(entry.path().to_string_lossy().into_owned()));
        }
    }
    Ok(found)
}

/// ダウンロードを中止したときのエラー文（画面は、この文で「失敗」と「中止」を見分ける）
pub const DOWNLOAD_CANCELLED: &str = "ダウンロードを中止しました";
pub const AUDIO_ANALYSIS_MAX_BYTES: usize = 48 * 1024 * 1024;

/// 波形の計測に使う音源をメモリーに読み込む。端末へのダウンロードとしては保存しない。
pub async fn audio_for_analysis(base: &str, id: &str) -> Result<Vec<u8>, String> {
    let route = format!("/api/v1/library/tracks/{}/audio", checked_id(id)?);
    let url = build_url(base, &route, &[])?;
    let mut response = streaming_client()?.get(url).send().await.map_err(transport_error)?;
    if !response.status().is_success() {
        return Err(format!("計測用の音声を取得できません（HTTP {}）", response.status()));
    }
    if response.content_length().is_some_and(|length| length > AUDIO_ANALYSIS_MAX_BYTES as u64) {
        return Err("計測用の音声が大きすぎます".into());
    }
    let mut data = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(transport_error)? {
        if chunk.len() > AUDIO_ANALYSIS_MAX_BYTES - data.len() {
            return Err("計測用の音声が大きすぎます".into());
        }
        data.extend_from_slice(&chunk);
    }
    Ok(data)
}

/// 解析結果の上限（サーバーと同じ）
pub const ANALYSIS_MAX_BYTES: usize = 4 * 1024 * 1024;

/// 置いてある解析結果を読む（`GET .../analysis?v=`）。まだ無ければ None。
/// 解析結果は小さいので、曲をまるごと読んで計算するより、ずっと早く演出とつなぎを始められる
pub async fn stored_analysis(base: &str, id: &str, version: u32) -> Result<Option<String>, String> {
    let route = format!("/api/v1/library/tracks/{}/analysis", checked_id(id)?);
    let url = build_url(base, &route, &[("v", &version.to_string())])?;
    let response = client(SHORT_TIMEOUT)?.get(url).send().await.map_err(transport_error)?;
    if response.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(None);
    }
    if !response.status().is_success() {
        return Err(format!("解析結果を取得できません（HTTP {}）", response.status()));
    }
    if response.content_length().is_some_and(|length| length > ANALYSIS_MAX_BYTES as u64) {
        return Err("解析結果が大きすぎます".into());
    }
    let text = response.text().await.map_err(transport_error)?;
    if text.len() > ANALYSIS_MAX_BYTES {
        return Err("解析結果が大きすぎます".into());
    }
    Ok(Some(text))
}

/// 端末に保存した曲の解析結果の置き場所（保存した曲の置き場所 `offline` の隣）。
/// `offline` の中に置くと、保存した曲の一覧に混ざってしまうので、別のフォルダにする
pub fn analysis_dir(offline: &std::path::Path) -> std::path::PathBuf {
    offline.parent().unwrap_or(offline).join("offline-analysis")
}

/// 解析結果の保存先（`<曲ID>.v<解析のやり方の番号>.json`）。やり方の番号が違う結果は、別のファイルになるので読まれない
fn analysis_file(offline: &std::path::Path, id: &str, version: u32) -> Result<std::path::PathBuf, String> {
    Ok(analysis_dir(offline).join(format!("{}.v{version}.json", checked_id(id)?)))
}

/// 解析結果を、保存した曲と一緒に端末に置く（電波が無くても、光の演出とつなぎを始められるように）。
/// 書きかけは残さない（`.part` に書いてから名前を変える）
pub fn keep_analysis(offline: &std::path::Path, id: &str, version: u32, body: &str) -> Result<(), String> {
    if body.len() > ANALYSIS_MAX_BYTES {
        return Err("解析結果が大きすぎます".into());
    }
    let path = analysis_file(offline, id, version)?;
    let dir = analysis_dir(offline);
    std::fs::create_dir_all(&dir).map_err(|e| format!("解析結果の置き場所を作れません: {e}"))?;
    let part = path.with_extension(format!("{}.part", unique_suffix()));
    std::fs::write(&part, body).map_err(|e| format!("解析結果を保存できません: {e}"))?;
    std::fs::rename(&part, &path).map_err(|e| {
        let _ = std::fs::remove_file(&part);
        format!("解析結果を保存できません: {e}")
    })
}

/// 端末に置いた解析結果を読む。無ければ None
pub fn kept_analysis(offline: &std::path::Path, id: &str, version: u32) -> Result<Option<String>, String> {
    match std::fs::read_to_string(analysis_file(offline, id, version)?) {
        Ok(text) => Ok(Some(text)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("解析結果を読めません: {e}")),
    }
}

/// 曲の保存を消すときに、置いた解析結果も消す（解析のやり方の番号が違うものも）。曲 ID は完全一致（a1 と a10 を取り違えない）
pub fn forget_analysis(offline: &std::path::Path, id: &str) -> Result<(), String> {
    checked_id(id)?;
    let entries = match std::fs::read_dir(analysis_dir(offline)) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(format!("解析結果の置き場所を読めません: {e}")),
    };
    let own = format!("{id}.v");
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let Some(rest) = name.strip_prefix(&own) else { continue };
        // 「<番号>.json」または書きかけの「<番号>.<印>.part」だけ（a1.v1… と a1.v2… は同じ曲、a10.v1… は別の曲）
        if rest.split('.').next().is_some_and(|v| !v.is_empty() && v.chars().all(|c| c.is_ascii_digit())) {
            let _ = std::fs::remove_file(entry.path());
        }
    }
    Ok(())
}

/// 解析結果を置く（`PUT .../analysis?v=`）。中身は画面側が作った JSON
pub async fn store_analysis(base: &str, id: &str, version: u32, body: String) -> Result<(), String> {
    if body.len() > ANALYSIS_MAX_BYTES {
        return Err("解析結果が大きすぎます".into());
    }
    let route = format!("/api/v1/library/tracks/{}/analysis", checked_id(id)?);
    let url = build_url(base, &route, &[("v", &version.to_string())])?;
    let response = client(SHORT_TIMEOUT)?
        .put(url)
        .header(reqwest::header::CONTENT_TYPE, "application/json")
        .body(body)
        .send()
        .await
        .map_err(transport_error)?;
    if !response.status().is_success() {
        return Err(format!("解析結果を保存できません（HTTP {}）", response.status()));
    }
    Ok(())
}

/// 色を測るためのジャケット画像の上限（ふつうは数百 KB）
pub const COVER_PALETTE_MAX_BYTES: usize = 8 * 1024 * 1024;

/// ジャケット画像の中身を取る（`GET .../cover`）。D.P.G.K.モードの演出の色を、画面側で測るために使う。
/// 画面（WebView）から直接読むと、サーバーが「ほかの画面に画素を読ませてよい」という知らせ（CORS）を付けていないため、
/// 画像は表示できても、色を読むことは拒まれる。ここ（Rust）からの取得には、その制限が無い
pub async fn cover_for_palette(base: &str, id: &str) -> Result<Vec<u8>, String> {
    let route = format!("/api/v1/library/tracks/{}/cover", checked_id(id)?);
    // 色を測るだけなので、いちばん小さい版で足りる（古いサーバーは指定を無視して元の画像を返す）
    let url = build_url(base, &route, &[("size", "160")])?;
    let mut response = client(SHORT_TIMEOUT)?.get(url).send().await.map_err(transport_error)?;
    if !response.status().is_success() {
        return Err(format!("ジャケットを取得できません（HTTP {}）", response.status()));
    }
    let is_image = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| value.starts_with("image/"));
    if !is_image {
        return Err("ジャケットの画像ではありません".into());
    }
    if response.content_length().is_some_and(|length| length > COVER_PALETTE_MAX_BYTES as u64) {
        return Err("ジャケットの画像が大きすぎます".into());
    }
    let mut data = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(transport_error)? {
        if chunk.len() > COVER_PALETTE_MAX_BYTES - data.len() {
            return Err("ジャケットの画像が大きすぎます".into());
        }
        data.extend_from_slice(&chunk);
    }
    Ok(data)
}

/// 曲の音声を端末に保存する（`GET .../audio` の中身を、`dir` に `<曲ID>.<拡張子>` として書く）。
/// 途中で失敗しても中途半端なファイルは残らない（`.part` に書いてから名前を変える）。
pub async fn download_track(base: &str, id: &str, dir: &std::path::Path) -> Result<std::path::PathBuf, String> {
    let never = std::sync::atomic::AtomicBool::new(false);
    Ok(download_track_with(base, id, dir, QUALITY_ORIGINAL, &never, |_, _| {}).await?.path)
}

/// 書きかけのファイル名に付ける、保存ごとに違う文字（時刻と、この中での通し番号）
fn unique_suffix() -> String {
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!("{nanos}-{}", NEXT.fetch_add(1, std::sync::atomic::Ordering::SeqCst))
}

/// 元の音質（サーバーに品質を頼まない）
pub const QUALITY_ORIGINAL: &str = "original";

/// ダウンロードの品質の名前を確かめる（F25：original・standard・saver）
pub fn checked_quality(quality: &str) -> Result<&str, String> {
    match quality {
        "original" | "standard" | "saver" => Ok(quality),
        other => Err(format!("品質の指定が正しくありません: {other}")),
    }
}

/// 保存できた曲（ファイルの場所と、実際に保存した品質）
#[derive(Debug)]
pub struct Downloaded {
    pub path: std::path::PathBuf,
    /// サーバーが返した品質（変換しない曲や、変換できなかったときは original）
    pub quality: String,
}

/// 曲の音声を、少しずつ読みながら端末に保存する。
///   - `progress(届いたバイト数, 全体のバイト数)` を、読むたびに呼ぶ（全体が分からないときは None）
///   - `cancel` が立ったら、次のかたまりを読む前にやめ、書きかけの `.part` を消して `DOWNLOAD_CANCELLED` を返す
/// 前の保存（同じ曲の別の形式など）は、全部読み終わってから消すので、途中でやめても前の保存は残る。
pub async fn download_track_with(
    base: &str,
    id: &str,
    dir: &std::path::Path,
    quality: &str,
    cancel: &std::sync::atomic::AtomicBool,
    mut progress: impl FnMut(u64, Option<u64>),
) -> Result<Downloaded, String> {
    use std::io::Write;
    use std::sync::atomic::Ordering;

    let route = format!("/api/v1/library/tracks/{}/audio", checked_id(id)?);
    // 元の音質のときは何も付けない（品質に対応していない古いサーバーでも、そのまま動く）
    let query: Vec<(&str, &str)> = match checked_quality(quality)? {
        QUALITY_ORIGINAL => vec![],
        other => vec![("quality", other)],
    };
    let url = build_url(base, &route, &query)?;
    // 全体の時間切れではなく、「つながらない・届かなくなった」で切る（細い回線でも、届き続けていれば大きな曲を最後まで保存できる。
    // 止まったときは 30 秒で失敗になるので、中止もそれ以上待たせない）
    let mut response = streaming_client()?.get(url).send().await.map_err(transport_error)?;
    let status = response.status();
    if !status.is_success() {
        let body: Value = response.json().await.unwrap_or(Value::Null);
        return Err(error_message(status, &body));
    }
    let content_type = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(str::to_owned);
    let ext = extension_for(content_type.as_deref());
    let total = response.content_length();
    // 実際に返ってきた品質（古いサーバーは何も付けないので、元の音質とみなす）
    let actual = response
        .headers()
        .get("x-mujica-quality")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| checked_quality(v).ok())
        .unwrap_or(QUALITY_ORIGINAL)
        .to_owned();

    std::fs::create_dir_all(dir).map_err(|e| format!("保存先を作れません: {e}"))?;
    // 書きかけの名前は、保存ごとに変える。同じ曲を同時に 2 つ保存しても（自動の保存と、自分で押した保存が重なったなど）、
    // 同じファイルに書き合って壊れないように
    let part = dir.join(format!("{id}.{ext}.{}.part", unique_suffix()));
    let path = dir.join(format!("{id}.{ext}"));
    let mut file = std::fs::File::create(&part).map_err(|e| format!("保存できません: {e}"))?;
    // 途中でやめる・失敗するときは、書きかけを消してからエラーを返す
    let abandon = |file: std::fs::File, message: String| {
        drop(file);
        let _ = std::fs::remove_file(&part);
        Err(message)
    };

    let mut received: u64 = 0;
    progress(received, total);
    loop {
        if cancel.load(Ordering::SeqCst) {
            return abandon(file, DOWNLOAD_CANCELLED.to_owned());
        }
        let chunk = match response.chunk().await {
            Ok(Some(chunk)) => chunk,
            Ok(None) => break, // 全部読み終わった
            Err(e) => return abandon(file, format!("音声の読み込みに失敗しました: {e}")),
        };
        if let Err(e) = file.write_all(&chunk) {
            return abandon(file, format!("保存できません: {e}"));
        }
        received += chunk.len() as u64;
        progress(received, total);
    }
    if let Err(e) = file.flush() {
        return abandon(file, format!("保存できません: {e}"));
    }
    drop(file);

    // 全部そろってから、前の保存（書きかけの自分以外）を消し、名前を変えて完成させる
    remove_offline_files_except(dir, id, &part)?;
    std::fs::rename(&part, &path).map_err(|e| format!("保存を完了できません: {e}"))?;
    Ok(Downloaded { path, quality: actual })
}

// ===== 保存の記録（F25・F26）=====
// 曲ごとに「自分で保存したか、自動か（スマートダウンロード）」「品質」「保存した時刻」を、保存先の offline-index.json に残す。
// 記録の無い曲（記録を始める前に保存した曲）は、自分で保存した元の音質の曲とみなす。

/// 保存の記録のファイル名（保存先の中に置く。曲の一覧には出さない）
pub const OFFLINE_INDEX: &str = "offline-index.json";

/// 曲ごとの記録
#[derive(Clone, Debug, serde::Serialize, serde::Deserialize, PartialEq)]
pub struct OfflineMeta {
    /// manual（自分で保存）・smart（スマートダウンロードが保存）
    pub origin: String,
    /// 実際に保存した品質（小さくならない曲は、頼んでも元の音質になる）
    pub quality: String,
    /// 頼んだ品質（「この品質で入れ直す」の対象を決めるのに使う。記録を始める前の保存には無い）
    #[serde(default)]
    pub requested: Option<String>,
    /// 保存した時刻（UNIX 秒）
    pub saved_at: u64,
}

/// 画面に渡す、保存した曲の一覧の 1 件
#[derive(Clone, Debug, serde::Serialize, PartialEq)]
pub struct OfflineEntry {
    pub id: String,
    pub path: String,
    pub origin: String,
    pub quality: String,
    /// 頼んだ品質（記録の無い古い保存は、実際の品質と同じとみなす）
    pub requested: String,
    pub saved_at: u64,
    pub bytes: u64,
}

/// 記録の読み書きを、同時に 1 つだけにする（自分で押した保存と自動の保存が、同時に終わることがあるため）
static INDEX_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// 「自分で保存」か「自動」かを確かめる
pub fn checked_origin(origin: &str) -> Result<&str, String> {
    match origin {
        "manual" | "smart" => Ok(origin),
        other => Err(format!("保存のしかたの指定が正しくありません: {other}")),
    }
}

fn read_index(dir: &std::path::Path) -> std::collections::BTreeMap<String, OfflineMeta> {
    std::fs::read_to_string(dir.join(OFFLINE_INDEX))
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

fn write_index(dir: &std::path::Path, index: &std::collections::BTreeMap<String, OfflineMeta>) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| format!("保存先を作れません: {e}"))?;
    let text = serde_json::to_string(index).map_err(|e| format!("保存の記録を作れません: {e}"))?;
    // 書きかけで止まっても記録が壊れないよう、別の名前に書いてから置き換える
    let part = dir.join(format!("{OFFLINE_INDEX}.part"));
    std::fs::write(&part, text).map_err(|e| format!("保存の記録を書けません: {e}"))?;
    std::fs::rename(&part, dir.join(OFFLINE_INDEX)).map_err(|e| format!("保存の記録を書けません: {e}"))
}

/// 保存した曲の記録を残す（同じ曲の前の記録は置き換える）
pub fn record_offline(dir: &std::path::Path, id: &str, meta: OfflineMeta) -> Result<(), String> {
    let _guard = INDEX_LOCK.lock().map_err(|_| "保存の記録を開けません".to_owned())?;
    let mut index = read_index(dir);
    index.insert(id.to_owned(), meta);
    write_index(dir, &index)
}

/// 曲の記録を消す（保存を消したとき）
pub fn forget_offline(dir: &std::path::Path, id: &str) -> Result<(), String> {
    let _guard = INDEX_LOCK.lock().map_err(|_| "保存の記録を開けません".to_owned())?;
    let mut index = read_index(dir);
    if index.remove(id).is_some() {
        write_index(dir, &index)?;
    }
    Ok(())
}

/// 「自分で保存」と「自動」を切り替える（自動で保存した曲を、自分のものにするとき）
pub fn set_offline_origin(dir: &std::path::Path, id: &str, origin: &str) -> Result<(), String> {
    let origin = checked_origin(origin)?;
    let _guard = INDEX_LOCK.lock().map_err(|_| "保存の記録を開けません".to_owned())?;
    let mut index = read_index(dir);
    let meta = index.entry(id.to_owned()).or_insert_with(|| OfflineMeta {
        origin: "manual".to_owned(),
        quality: QUALITY_ORIGINAL.to_owned(),
        requested: None,
        saved_at: 0,
    });
    meta.origin = origin.to_owned();
    write_index(dir, &index)
}

/// 保存した曲の一覧（ファイルと記録を合わせる。記録の無い曲は、自分で保存した元の音質の曲として扱う）
pub fn offline_entries(dir: &std::path::Path) -> Result<Vec<OfflineEntry>, String> {
    let files = offline_files(dir)?;
    let index = {
        let _guard = INDEX_LOCK.lock().map_err(|_| "保存の記録を開けません".to_owned())?;
        read_index(dir)
    };
    let mut entries: Vec<OfflineEntry> = files
        .into_iter()
        .map(|(id, path)| {
            let path = path.as_str().unwrap_or_default().to_owned();
            let meta = std::fs::metadata(&path).ok();
            let bytes = meta.as_ref().map(|m| m.len()).unwrap_or(0);
            let modified = meta
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs())
                .unwrap_or(0);
            let known = index.get(&id).cloned().unwrap_or(OfflineMeta {
                origin: "manual".to_owned(),
                quality: QUALITY_ORIGINAL.to_owned(),
                requested: None,
                saved_at: modified,
            });
            let requested = known.requested.clone().unwrap_or_else(|| known.quality.clone());
            OfflineEntry { id, path, origin: known.origin, quality: known.quality, requested, saved_at: known.saved_at, bytes }
        })
        .collect();
    entries.sort_by(|a, b| a.id.cmp(&b.id));
    Ok(entries)
}

/// `remove_offline_files` と同じだが、`keep` のファイルだけは残す（保存中の `.part` を消さないため）
// ほかの保存が書いている途中のファイル（.part）は消さない（同時に保存しているとき、相手の書きかけを消さないように）
fn remove_offline_files_except(dir: &std::path::Path, id: &str, keep: &std::path::Path) -> Result<(), String> {
    let entries = match std::fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(_) => return Ok(()),
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.split('.').next() == Some(id) && entry.path() != keep && !name.ends_with(".part") {
            std::fs::remove_file(entry.path()).map_err(|e| format!("保存を消せません: {e}"))?;
        }
    }
    Ok(())
}

/// 端末の音声を Mujica に送り、音楽フォルダの `folder` に保存して登録する（`PUT /api/v1/library/upload`）。
/// 応答は登録された曲。送るのは本文のバイト列で、同じ名前があれば保存名が変わる（サーバーが付ける）。
pub async fn upload_file(base: &str, folder: &str, name: &str, bytes: Vec<u8>) -> Result<Value, String> {
    let url = build_url(base, "/api/v1/library/upload", &[("folder", folder), ("name", name)])?;
    let response = client(REGISTER_TIMEOUT)?
        .put(url)
        .body(bytes)
        .send()
        .await
        .map_err(transport_error)?;
    read_json(response).await
}

/// プレイリストを削除する（`DELETE /api/v1/playlists/{id}`）。成功時の本文は無い（204）。
pub async fn delete_playlist(base: &str, id: &str) -> Result<Value, String> {
    let route = format!("/api/v1/playlists/{}", checked_id(id)?);
    let url = build_url(base, &route, &[])?;
    let response = client(SHORT_TIMEOUT)?.delete(url).send().await.map_err(transport_error)?;
    read_json(response).await
}

/// 曲をライブラリに登録する（`POST /api/v1/library/tracks` に `{"path"}`）。
pub async fn register_track(base: &str, path: &str) -> Result<Value, String> {
    let url = build_url(base, "/api/v1/library/tracks", &[])?;
    let response = client(REGISTER_TIMEOUT)?
        .post(url)
        .json(&serde_json::json!({ "path": path }))
        .send()
        .await
        .map_err(transport_error)?;
    read_json(response).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use reqwest::StatusCode;
    use serde_json::json;

    #[test]
    fn build_url_joins_route_and_encodes_query() {
        let url = build_url("http://100.1.2.3:3920/", "/api/v1/source/files", &[("path", "音楽/a b.flac")]).unwrap();
        assert_eq!(url.path(), "/api/v1/source/files");
        assert_eq!(
            url.query_pairs().find(|(k, _)| k == "path").unwrap().1,
            "音楽/a b.flac"
        );
    }

    #[test]
    fn track_list_url_carries_paging_and_search() {
        let url = build_url(
            "http://mujica.test",
            "/api/v1/library/tracks",
            &[("limit", "100"), ("offset", "200"), ("q", "青い 波")],
        )
        .unwrap();
        let pairs: Vec<(String, String)> = url.query_pairs().map(|(k, v)| (k.into(), v.into())).collect();
        assert!(pairs.contains(&("limit".into(), "100".into())));
        assert!(pairs.contains(&("offset".into(), "200".into())));
        assert!(pairs.contains(&("q".into(), "青い 波".into())));
    }

    #[test]
    fn upload_url_carries_folder_and_name_as_is() {
        let url = build_url(
            "http://mujica.test",
            "/api/v1/library/upload",
            &[("folder", "音楽/夏"), ("name", "海 1.flac")],
        )
        .unwrap();
        let pairs: Vec<(String, String)> = url.query_pairs().map(|(k, v)| (k.into(), v.into())).collect();
        assert!(pairs.contains(&("folder".into(), "音楽/夏".into())));
        assert!(pairs.contains(&("name".into(), "海 1.flac".into())));
        assert_eq!(url.path(), "/api/v1/library/upload");
    }

    #[test]
    fn build_url_trims_trailing_slashes_and_rejects_other_schemes() {
        let url = build_url("  https://example.test///  ", "/api/v1/health", &[]).unwrap();
        assert_eq!(url.as_str(), "https://example.test/api/v1/health");
        assert!(build_url("ftp://example.test", "/api/v1/health", &[]).is_err());
        assert!(build_url("example.test", "/api/v1/health", &[]).is_err());
        assert!(build_url("", "/api/v1/health", &[]).is_err());
    }

    #[test]
    fn manifest_pages_are_joined_and_playlists_come_from_the_first_page() {
        let first = json!({"tracks": [{"id": "a"}, {"id": "b"}], "playlists": [{"id": "pl"}], "next_after": "b"});
        let second = json!({"tracks": [{"id": "c"}], "playlists": [], "next_after": null});
        let merged = merge_manifest_pages(&[first, second]);
        let ids: Vec<&str> = merged["tracks"]
            .as_array()
            .unwrap()
            .iter()
            .map(|t| t["id"].as_str().unwrap())
            .collect();
        assert_eq!(ids, vec!["a", "b", "c"]);
        assert_eq!(merged["playlists"][0]["id"], "pl");
    }

    #[test]
    fn audio_content_types_map_to_playable_extensions() {
        assert_eq!(extension_for(Some("audio/flac")), "flac");
        assert_eq!(extension_for(Some("audio/mpeg; charset=binary")), "mp3");
        assert_eq!(extension_for(Some("AUDIO/MP4")), "m4a");
        assert_eq!(extension_for(Some("application/octet-stream")), "bin");
        assert_eq!(extension_for(None), "bin");
    }

    #[test]
    fn offline_files_list_and_remove_only_the_given_track() {
        // 端末の保存先は、テスト専用のフォルダ（プロセス ID で他と分ける）。終わったら中身と一緒に消す。
        let dir = std::env::temp_dir().join(format!("mujica-offline-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let names = ["a1.mp3", "a1.flac.part", "b2.m4a", "a10.wav"];
        for name in names {
            std::fs::write(dir.join(name), b"x").unwrap();
        }

        // `.part` は一覧に出ない。曲 ID は完全一致（a1 と a10 を取り違えない）
        let listed = offline_files(&dir).unwrap();
        let mut ids: Vec<&str> = listed.keys().map(String::as_str).collect();
        ids.sort();
        assert_eq!(ids, vec!["a1", "a10", "b2"]);

        remove_offline_files(&dir, "a1").unwrap();
        let after = offline_files(&dir).unwrap();
        assert!(!after.contains_key("a1"));
        assert!(after.contains_key("a10"));
        assert!(after.contains_key("b2"));

        for name in ["a10.wav", "b2.m4a"] {
            std::fs::remove_file(dir.join(name)).unwrap();
        }
        std::fs::remove_dir(&dir).unwrap();
    }

    #[test]
    fn import_job_actions_are_limited_to_the_three_known_ones() {
        assert!(checked_import_action("cancel").is_ok());
        assert!(checked_import_action("resume").is_ok());
        assert!(checked_import_action("retry-failures").is_ok());
        assert!(checked_import_action("delete").is_err());
        assert!(checked_import_action("cancel/../x").is_err());
    }

    #[test]
    fn playlist_ids_must_not_break_the_route() {
        assert!(checked_id("abc-123_X").is_ok());
        for id in ["", "a/b", "../x", "a b", "a?b=1", "a#b"] {
            assert!(checked_id(id).is_err(), "{id:?}");
        }
    }

    #[test]
    fn read_json_treats_a_cut_body_as_failure_even_on_success() {
        // 本文が途中で切れた成功の応答は、空の値で成功にしない（プレイリストが黙って空に見えるのを防ぐ）
        assert!(parse_body(StatusCode::OK, br#"{"playlists":[{"id":"a""#).is_err());
        assert_eq!(parse_body(StatusCode::OK, br#"{"ok":true}"#), Ok(json!({"ok": true})));
        // 本文の無い成功は、空の値で成功
        assert_eq!(parse_body(StatusCode::NO_CONTENT, b""), Ok(Value::Null));
        assert_eq!(parse_body(StatusCode::OK, b"  \n"), Ok(Value::Null));
        // 失敗の応答は、本文が読めてもなくても失敗
        let body = br#"{"error":{"code":"not_found","message":"no"}}"#;
        assert_eq!(parse_body(StatusCode::NOT_FOUND, body), Err("no（not_found）".to_string()));
        assert!(parse_body(StatusCode::BAD_GATEWAY, b"<html>").is_err());
    }

    #[test]
    fn error_message_uses_the_server_error_body() {
        let body = json!({"error": {"code": "invalid_source_path", "message": "bad"}});
        assert_eq!(error_message(StatusCode::BAD_REQUEST, &body), "bad（invalid_source_path）");
    }

    #[test]
    fn error_message_falls_back_to_status_when_body_is_unknown() {
        let message = error_message(StatusCode::BAD_GATEWAY, &Value::Null);
        assert!(message.contains("502"), "{message}");
    }

    // ===== ダウンロード（少しずつ読む・進み具合・中止）=====

    // 1 回だけ応答する、テスト用の小さな HTTP サーバー。音声の代わりに body を、16KB ずつ少し間をあけて送る
    fn serve_once(body: Vec<u8>) -> String {
        serve_once_as(body, "audio/mpeg")
    }

    // serve_once と同じ。応答の種類（Content-Type）を選べる
    fn serve_once_as(body: Vec<u8>, content_type: &'static str) -> String {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut request = [0u8; 4096];
            let _ = stream.read(&mut request);
            let head = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            );
            let _ = stream.write_all(head.as_bytes());
            for chunk in body.chunks(16 * 1024) {
                if stream.write_all(chunk).is_err() {
                    return; // 受け手が途中でやめた（中止のテスト）
                }
                let _ = stream.flush();
                std::thread::sleep(std::time::Duration::from_millis(5));
            }
        });
        format!("http://{address}")
    }

    #[test]
    fn download_writes_the_whole_file_reports_progress_and_replaces_the_old_copy() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("t1.flac"), b"old").unwrap(); // 前の保存（別の形式）
        let body: Vec<u8> = (0..200_000u32).map(|i| (i % 251) as u8).collect();
        let base = serve_once(body.clone());
        let cancel = std::sync::atomic::AtomicBool::new(false);
        let mut reports: Vec<(u64, Option<u64>)> = Vec::new();
        let path = tauri::async_runtime::block_on(download_track_with(&base, "t1", dir.path(), QUALITY_ORIGINAL, &cancel, |r, t| reports.push((r, t)))).unwrap().path;
        assert_eq!(std::fs::read(&path).unwrap(), body);
        assert_eq!(path.file_name().unwrap(), "t1.mp3");
        assert!(!dir.path().join("t1.flac").exists(), "前の保存は消える");
        assert!(!dir.path().join("t1.mp3.part").exists(), "書きかけは残らない");
        assert_eq!(reports.last().copied(), Some((200_000, Some(200_000))));
        assert!(reports.len() > 2, "少しずつ進み具合が届く: {}", reports.len());
    }

    #[test]
    fn cancelled_download_removes_the_partial_file_and_keeps_the_old_copy() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("t2.flac"), b"old").unwrap();
        let base = serve_once(vec![7u8; 400_000]);
        let cancel = std::sync::atomic::AtomicBool::new(false);
        // 最初のかたまりが届いたところで「中止」を押す
        let result = tauri::async_runtime::block_on(download_track_with(&base, "t2", dir.path(), QUALITY_ORIGINAL, &cancel, |received, _| {
            if received > 0 {
                cancel.store(true, std::sync::atomic::Ordering::SeqCst);
            }
        }));
        assert_eq!(result.unwrap_err(), DOWNLOAD_CANCELLED);
        assert!(!dir.path().join("t2.mp3").exists(), "途中の曲は保存されない");
        assert!(!dir.path().join("t2.mp3.part").exists(), "書きかけは消える");
        assert_eq!(std::fs::read(dir.path().join("t2.flac")).unwrap(), b"old", "前の保存は残る");
    }

    #[test]
    fn offline_index_records_origin_and_quality_and_old_files_count_as_manual() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("old.mp3"), b"12345").unwrap(); // 記録を始める前に保存した曲
        std::fs::write(dir.path().join("new.m4a"), b"123").unwrap();
        record_offline(dir.path(), "new", OfflineMeta { origin: "smart".into(), quality: "standard".into(), requested: Some("standard".into()), saved_at: 1_700_000_000 }).unwrap();
        // 小さくならないので元の音質で保存した曲：頼んだ品質（標準）も残す
        std::fs::write(dir.path().join("low.mp3"), b"1").unwrap();
        record_offline(dir.path(), "low", OfflineMeta { origin: "manual".into(), quality: "original".into(), requested: Some("standard".into()), saved_at: 1 }).unwrap();
        let entries = offline_entries(dir.path()).unwrap();
        assert_eq!(entries.len(), 3, "記録のファイルは曲として数えない: {entries:?}");
        let low = entries.iter().find(|e| e.id == "low").unwrap();
        assert_eq!((low.quality.as_str(), low.requested.as_str()), ("original", "standard"));
        let new = entries.iter().find(|e| e.id == "new").unwrap();
        assert_eq!((new.origin.as_str(), new.quality.as_str(), new.saved_at, new.bytes), ("smart", "standard", 1_700_000_000, 3));
        let old = entries.iter().find(|e| e.id == "old").unwrap();
        assert_eq!((old.origin.as_str(), old.quality.as_str(), old.requested.as_str(), old.bytes), ("manual", "original", "original", 5));
        // 自動で保存した曲を、自分のものにする
        set_offline_origin(dir.path(), "new", "manual").unwrap();
        assert_eq!(offline_entries(dir.path()).unwrap().iter().find(|e| e.id == "new").unwrap().origin, "manual");
        assert!(set_offline_origin(dir.path(), "new", "other").is_err());
        // 保存を消したら、記録も消す
        forget_offline(dir.path(), "new").unwrap();
        assert!(!read_index(dir.path()).contains_key("new"));
    }

    #[test]
    fn quality_names_are_checked() {
        assert!(checked_quality("standard").is_ok());
        assert!(checked_quality("saver").is_ok());
        assert!(checked_quality("lossless").is_err());
    }

    #[test]
    fn saving_the_same_track_twice_at_once_leaves_one_whole_file() {
        let dir = tempfile::tempdir().unwrap();
        let first: Vec<u8> = (0..200_000u32).map(|i| (i % 7) as u8).collect();
        let second: Vec<u8> = (0..200_000u32).map(|i| (i % 11) as u8).collect();
        let (a, b) = (serve_once(first.clone()), serve_once(second.clone()));
        let never = std::sync::atomic::AtomicBool::new(false);
        // 2 つの保存を、同時に走らせる
        let results: Vec<Result<Downloaded, String>> = std::thread::scope(|scope| {
            let handles = [a, b].map(|base| {
                let (dir, never) = (dir.path(), &never);
                scope.spawn(move || tauri::async_runtime::block_on(download_track_with(&base, "same", dir, QUALITY_ORIGINAL, never, |_, _| {})))
            });
            handles.into_iter().map(|h| h.join().unwrap()).collect()
        });
        assert!(results.iter().any(|r| r.is_ok()), "少なくとも 1 つは保存できる: {results:?}");
        let files: Vec<String> = std::fs::read_dir(dir.path())
            .unwrap()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(files, vec!["same.mp3".to_string()], "完成したファイルが 1 つだけ。書きかけは残らない");
        let saved = std::fs::read(dir.path().join("same.mp3")).unwrap();
        assert!(saved == first || saved == second, "どちらか一方の、壊れていない中身");
    }

    #[test]
    fn cover_for_palette_returns_the_image_and_refuses_what_is_not_an_image() {
        let image: Vec<u8> = (0..5_000u32).map(|i| (i % 253) as u8).collect();
        let base = serve_once_as(image.clone(), "image/jpeg");
        assert_eq!(tauri::async_runtime::block_on(cover_for_palette(&base, "t1")).unwrap(), image);
        let base = serve_once_as(b"<html>".to_vec(), "text/html");
        assert!(tauri::async_runtime::block_on(cover_for_palette(&base, "t1")).is_err());
        assert!(tauri::async_runtime::block_on(cover_for_palette("http://127.0.0.1:9", "../x")).is_err());
    }

    #[test]
    fn 解析結果は保存した曲の一覧に混ざらず_曲を消すと一緒に消える() {
        // テスト専用のフォルダ（プロセス ID で他と分ける）。終わったら消す
        let root = std::env::temp_dir().join(format!("mujica-analysis-test-{}", std::process::id()));
        let offline = root.join("offline");
        std::fs::create_dir_all(&offline).unwrap();
        std::fs::write(offline.join("a1.mp3"), b"x").unwrap();
        keep_analysis(&offline, "a1", 1, r#"{"a":1}"#).unwrap();
        keep_analysis(&offline, "a1", 2, r#"{"a":2}"#).unwrap();
        keep_analysis(&offline, "a10", 1, r#"{"b":1}"#).unwrap();
        // 保存した曲の一覧には、曲のファイルだけが出る
        assert_eq!(offline_files(&offline).unwrap().len(), 1);
        assert_eq!(kept_analysis(&offline, "a1", 1).unwrap().as_deref(), Some(r#"{"a":1}"#));
        assert_eq!(kept_analysis(&offline, "a1", 3).unwrap(), None, "やり方の番号が違えば無い");
        // 置き直せる（書きかけは残らない）
        keep_analysis(&offline, "a1", 1, r#"{"a":9}"#).unwrap();
        assert_eq!(kept_analysis(&offline, "a1", 1).unwrap().as_deref(), Some(r#"{"a":9}"#));
        // a1 を消しても、a10 は残る
        forget_analysis(&offline, "a1").unwrap();
        assert_eq!(kept_analysis(&offline, "a1", 1).unwrap(), None);
        assert_eq!(kept_analysis(&offline, "a1", 2).unwrap(), None);
        assert_eq!(kept_analysis(&offline, "a10", 1).unwrap().as_deref(), Some(r#"{"b":1}"#));
        let files: Vec<String> = std::fs::read_dir(analysis_dir(&offline)).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
        assert_eq!(files, vec!["a10.v1.json".to_string()]);
        // 不正な ID は受け付けない
        assert!(keep_analysis(&offline, "../x", 1, "{}").is_err());
        assert!(kept_analysis(&offline, "a/b", 1).is_err());
        let _ = std::fs::remove_dir_all(&root);
    }
}
