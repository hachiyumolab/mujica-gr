// Mujica API との通信（Desktop の Rust 側）。
// webview から直接呼ぶと CORS で弾かれるため、ここを経由する。
// Tauri に依存しない部分だけを置き、コマンドの受け口は lib.rs に書く（この部分だけ単独で検査できるように）。

use serde_json::Value;
use std::time::Duration;

/// 一覧や確認の通信の上限。
const SHORT_TIMEOUT: Duration = Duration::from_secs(30);
/// タグの読み取りを含む登録の上限（Qi Drive からファイルを読むため長めにする）。
const REGISTER_TIMEOUT: Duration = Duration::from_secs(300);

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
async fn read_json(response: reqwest::Response) -> Result<Value, String> {
    let status = response.status();
    let body: Value = response
        .json()
        .await
        .unwrap_or(Value::Null);
    if status.is_success() {
        Ok(body)
    } else {
        Err(error_message(status, &body))
    }
}

fn client(timeout: Duration) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(timeout)
        .build()
        .map_err(|e| format!("通信の準備に失敗しました: {e}"))
}

fn transport_error(e: reqwest::Error) -> String {
    format!("Mujica API に接続できません: {e}")
}

/// 疎通確認（`GET /api/v1/health`）。
pub async fn health(base: &str) -> Result<Value, String> {
    let url = build_url(base, "/api/v1/health", &[])?;
    let response = client(SHORT_TIMEOUT)?.get(url).send().await.map_err(transport_error)?;
    read_json(response).await
}

/// Qi Drive のフォルダ一覧（`GET /api/v1/source/files?path=`）。
/// 応答は Qi Drive の `{path, entries}` をそのまま返す。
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

/// 取り込みジョブの操作名を確かめる。使えるのは 3 つだけ（経路に入るので、それ以外は拒否する）。
fn checked_import_action(action: &str) -> Result<&str, String> {
    match action {
        "cancel" | "resume" | "retry-failures" => Ok(action),
        _ => Err("この操作は使えません".to_string()),
    }
}

/// 経路に入れる ID を確かめる。英数字・`-`・`_` だけを受け付け、それ以外は経路を壊すので拒否する。
fn checked_id(id: &str) -> Result<&str, String> {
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

/// 曲をライブラリから外す（`DELETE /api/v1/library/tracks/{id}`）。Qi Drive の実ファイルは消えない。
/// 成功時の本文は無い（204）。
pub async fn remove_track(base: &str, id: &str) -> Result<Value, String> {
    let route = format!("/api/v1/library/tracks/{}", checked_id(id)?);
    let url = build_url(base, &route, &[])?;
    let response = client(SHORT_TIMEOUT)?.delete(url).send().await.map_err(transport_error)?;
    read_json(response).await
}

/// 曲のタグと音声特性を、Qi Drive から読み直す（`POST /api/v1/library/tracks/{id}/rescan`）。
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

/// フォルダの取り込みを始める（`POST /api/v1/import-jobs` に `{"path"}`）。応答はジョブ。
pub async fn start_import_job(base: &str, path: &str) -> Result<Value, String> {
    let url = build_url(base, "/api/v1/import-jobs", &[])?;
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
    fn build_url_trims_trailing_slashes_and_rejects_other_schemes() {
        let url = build_url("  https://example.test///  ", "/api/v1/health", &[]).unwrap();
        assert_eq!(url.as_str(), "https://example.test/api/v1/health");
        assert!(build_url("ftp://example.test", "/api/v1/health", &[]).is_err());
        assert!(build_url("example.test", "/api/v1/health", &[]).is_err());
        assert!(build_url("", "/api/v1/health", &[]).is_err());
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
    fn error_message_uses_the_server_error_body() {
        let body = json!({"error": {"code": "invalid_source_path", "message": "bad"}});
        assert_eq!(error_message(StatusCode::BAD_REQUEST, &body), "bad（invalid_source_path）");
    }

    #[test]
    fn error_message_falls_back_to_status_when_body_is_unknown() {
        let message = error_message(StatusCode::BAD_GATEWAY, &Value::Null);
        assert!(message.contains("502"), "{message}");
    }
}
