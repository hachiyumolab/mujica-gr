use std::time::Duration;

use reqwest::{Client, Url};
use serde::Deserialize;
use serde_json::{json, Value};

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Operation {
    Health,
    Tracks {
        query: String,
        offset: u64,
    },
    Files {
        path: String,
        quick: bool,
    },
    Import {
        path: String,
    },
    Remove {
        id: String,
    },
    GetTrack {
        id: String,
        #[serde(default)]
        optional: bool,
    },
    LookupTracks {
        ids: Vec<String>,
    },
    Candidates {
        id: String,
    },
    Rescan {
        id: String,
    },
    Relink {
        id: String,
        path: String,
    },
    ListHistory {
        limit: u32,
        before_id: Option<i64>,
    },
    RecordHistory {
        track_id: String,
    },
    ListPlaylists,
    CreatePlaylist {
        name: String,
    },
    RenamePlaylist {
        id: String,
        name: String,
    },
    RemovePlaylist {
        id: String,
    },
    ReplacePlaylistTracks {
        id: String,
        track_ids: Vec<String>,
        expected_track_ids: Vec<String>,
    },
    ListImportJobs,
    ReadImportJob {
        id: String,
    },
    StartImportJob {
        path: String,
    },
    UpdateImportJob {
        id: String,
        action: JobAction,
    },
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum JobAction {
    Cancel,
    Resume,
    RetryFailures,
}

// 操作ごとに許可した経路へ、ひとつのIDだけを追加する。
fn resource_path(resource: &str, id: &str) -> Result<String, String> {
    if id.is_empty()
        || !id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
    {
        return Err("IDの形式が正しくありません。".into());
    }
    Ok(format!("/api/v1/{resource}/{id}"))
}

pub fn http_client() -> Client {
    Client::builder()
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_secs(60))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .expect("Mujica の HTTP クライアントを初期化できません")
}

// ブラウザーから呼べる操作を、ここで定義した Mujica API に限定する。
fn api_request(
    client: &Client,
    base_url: &str,
    operation: Operation,
) -> Result<reqwest::RequestBuilder, String> {
    let mut url = Url::parse(base_url).map_err(|_| "サーバーのURLを確認してください。")?;
    if !matches!(url.scheme(), "http" | "https")
        || url.host().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || url.path() != "/"
    {
        return Err("サーバーのURLにはアドレスとポートを入力してください。".into());
    }

    let request = match operation {
        Operation::Health => {
            url.set_path("/api/v1/health");
            client.get(url).timeout(Duration::from_secs(8))
        }
        Operation::Tracks { query, offset } => {
            url.set_path("/api/v1/library/tracks");
            url.query_pairs_mut()
                .append_pair("q", &query)
                .append_pair("offset", &offset.to_string());
            client.get(url)
        }
        Operation::Files { path, quick } => {
            url.set_path("/api/v1/source/files");
            url.query_pairs_mut().append_pair("path", &path);
            let request = client.get(url);
            if quick {
                request.timeout(Duration::from_secs(8))
            } else {
                request
            }
        }
        Operation::Import { path } => {
            url.set_path("/api/v1/library/tracks");
            // サーバーが音声を取り寄せる時間（最大600秒）を考慮する。
            client
                .post(url)
                .timeout(Duration::from_secs(620))
                .json(&json!({ "path": path }))
        }
        Operation::Remove { id } => {
            url.set_path(&resource_path("library/tracks", &id)?);
            client.delete(url)
        }
        Operation::LookupTracks { ids } => {
            url.set_path("/api/v1/library/tracks/lookup");
            client.post(url).json(&json!({ "ids": ids }))
        }
        Operation::GetTrack { id, .. } => {
            url.set_path(&resource_path("library/tracks", &id)?);
            client.get(url)
        }
        Operation::Candidates { id } => {
            url.set_path(&format!(
                "{}/relink-candidates",
                resource_path("library/tracks", &id)?
            ));
            client.get(url)
        }
        Operation::Rescan { id } => {
            url.set_path(&format!("{}/rescan", resource_path("library/tracks", &id)?));
            client.post(url).timeout(Duration::from_secs(620))
        }
        Operation::Relink { id, path } => {
            url.set_path(&format!("{}/relink", resource_path("library/tracks", &id)?));
            client
                .post(url)
                .timeout(Duration::from_secs(620))
                .json(&json!({ "path": path }))
        }
        Operation::ListHistory { limit, before_id } => {
            url.set_path("/api/v1/history");
            url.query_pairs_mut()
                .append_pair("limit", &limit.to_string());
            if let Some(id) = before_id {
                url.query_pairs_mut()
                    .append_pair("before_id", &id.to_string());
            }
            client.get(url)
        }
        Operation::RecordHistory { track_id } => {
            url.set_path("/api/v1/history");
            client.post(url).json(&json!({ "track_id": track_id }))
        }
        Operation::ListPlaylists => {
            url.set_path("/api/v1/playlists");
            client.get(url)
        }
        Operation::CreatePlaylist { name } => {
            url.set_path("/api/v1/playlists");
            client.post(url).json(&json!({ "name": name }))
        }
        Operation::RenamePlaylist { id, name } => {
            url.set_path(&resource_path("playlists", &id)?);
            client.patch(url).json(&json!({ "name": name }))
        }
        Operation::RemovePlaylist { id } => {
            url.set_path(&resource_path("playlists", &id)?);
            client.delete(url)
        }
        Operation::ReplacePlaylistTracks {
            id,
            track_ids,
            expected_track_ids,
        } => {
            url.set_path(&format!("{}/tracks", resource_path("playlists", &id)?));
            client
                .put(url)
                .json(&json!({ "track_ids": track_ids, "expected_track_ids": expected_track_ids }))
        }
        Operation::ListImportJobs => {
            url.set_path("/api/v1/import-jobs");
            client.get(url).timeout(Duration::from_secs(10))
        }
        Operation::ReadImportJob { id } => {
            url.set_path(&resource_path("import-jobs", &id)?);
            client.get(url).timeout(Duration::from_secs(10))
        }
        Operation::StartImportJob { path } => {
            url.set_path("/api/v1/import-jobs");
            client
                .post(url)
                .timeout(Duration::from_secs(15))
                .json(&json!({ "path": path }))
        }
        Operation::UpdateImportJob { id, action } => {
            let suffix = match action {
                JobAction::Cancel => "cancel",
                JobAction::Resume => "resume",
                JobAction::RetryFailures => "retry-failures",
            };
            url.set_path(&format!("{}/{suffix}", resource_path("import-jobs", &id)?));
            client.post(url).timeout(Duration::from_secs(15))
        }
    };
    Ok(request)
}

#[tauri::command]
pub async fn mujica_request(
    base_url: String,
    operation: Operation,
    client: tauri::State<'_, Client>,
) -> Result<Value, String> {
    let lookup = matches!(operation, Operation::LookupTracks { .. });
    let optional_track = matches!(operation, Operation::GetTrack { optional: true, .. });
    let request = api_request(&client, &base_url, operation)?;
    let response = request.send().await.map_err(|error| {
        if error.is_timeout() {
            "サーバーからの応答がタイムアウトしました。"
        } else {
            "Mujicaサーバーに接続できません。URLとネットワークを確認してください。"
        }
    })?;
    let status = response.status();
    // 旧サーバーには一括取得の経路がない。通信エラーと区別して個別取得へ戻せるようにする。
    if (lookup
        && matches!(
            status,
            reqwest::StatusCode::NOT_FOUND | reqwest::StatusCode::METHOD_NOT_ALLOWED
        ))
        || (optional_track && status == reqwest::StatusCode::NOT_FOUND)
        || status == reqwest::StatusCode::NO_CONTENT
    {
        return Ok(Value::Null);
    }
    let body = response.json::<Value>().await;
    if !status.is_success() {
        let message = body
            .ok()
            .and_then(|value| value["error"]["message"].as_str().map(str::to_owned));
        return Err(
            message.unwrap_or_else(|| format!("サーバーがエラーを返しました（HTTP {status}）。"))
        );
    }
    body.map_err(|_| "サーバーの応答形式が正しくありません。".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    // 画面と同じ JSON から、日時ページと曲順更新の実際の HTTP リクエストを組み立てる。
    #[test]
    fn history_and_playlist_operations_use_the_api_contract() {
        let client = http_client();
        let request = |operation| {
            let operation = serde_json::from_value(operation).unwrap();
            api_request(&client, "http://localhost:3920", operation)
                .unwrap()
                .build()
                .unwrap()
        };
        let history = request(json!({ "type": "list_history", "limit": 20, "before_id": 103 }));
        assert_eq!(history.method(), reqwest::Method::GET);
        assert_eq!(
            history.url().as_str(),
            "http://localhost:3920/api/v1/history?limit=20&before_id=103"
        );
        let first = request(json!({ "type": "list_history", "limit": 20 }));
        assert_eq!(first.url().query(), Some("limit=20"));

        let change = request(json!({ "type": "replace_playlist_tracks", "id": "summer-1",
            "track_ids": ["b", "a", "a"], "expected_track_ids": ["a", "b"] }));
        assert_eq!(change.method(), reqwest::Method::PUT);
        assert_eq!(change.url().path(), "/api/v1/playlists/summer-1/tracks");
        let payload: Value =
            serde_json::from_slice(change.body().unwrap().as_bytes().unwrap()).unwrap();
        assert_eq!(
            payload,
            json!({ "track_ids": ["b", "a", "a"], "expected_track_ids": ["a", "b"] })
        );
    }
}
