use std::time::Duration;

use reqwest::{Client, Url};
use serde::Deserialize;
use serde_json::{json, Value};

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Operation {
    Health,
    Tracks { query: String, offset: u64 },
    Files { path: String, quick: bool },
    Import { path: String },
    Remove { id: String },
    GetTrack { id: String },
    Candidates { id: String },
    Rescan { id: String },
    Relink { id: String, path: String },
    ListImportJobs,
    ReadImportJob { id: String },
    StartImportJob { path: String },
    UpdateImportJob { id: String, action: JobAction },
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum JobAction {
    Cancel,
    Resume,
    RetryFailures,
}

fn job_path(id: &str) -> Result<String, String> {
    if id.is_empty()
        || !id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
    {
        return Err("取り込みのIDが正しくありません。".into());
    }
    Ok(format!("/api/v1/import-jobs/{id}"))
}

fn track_path(id: &str) -> Result<String, String> {
    if id.is_empty()
        || !id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
    {
        return Err("曲のIDが正しくありません。".into());
    }
    Ok(format!("/api/v1/library/tracks/{id}"))
}

pub fn http_client() -> Client {
    Client::builder()
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_secs(60))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .expect("Mujica の HTTP クライアントを初期化できません")
}

// 画面から呼べる操作を、ここで定義した Mujica API に限定する。
#[tauri::command]
pub async fn mujica_request(
    base_url: String,
    operation: Operation,
    client: tauri::State<'_, Client>,
) -> Result<Value, String> {
    let mut url = Url::parse(&base_url).map_err(|_| "サーバーのURLを確認してください。")?;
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
            url.set_path(&track_path(&id)?);
            client.delete(url)
        }
        Operation::GetTrack { id } => {
            url.set_path(&track_path(&id)?);
            client.get(url)
        }
        Operation::Candidates { id } => {
            url.set_path(&format!("{}/relink-candidates", track_path(&id)?));
            client.get(url)
        }
        Operation::Rescan { id } => {
            url.set_path(&format!("{}/rescan", track_path(&id)?));
            client.post(url).timeout(Duration::from_secs(620))
        }
        Operation::Relink { id, path } => {
            url.set_path(&format!("{}/relink", track_path(&id)?));
            client
                .post(url)
                .timeout(Duration::from_secs(620))
                .json(&json!({ "path": path }))
        }
        Operation::ListImportJobs => {
            url.set_path("/api/v1/import-jobs");
            client.get(url).timeout(Duration::from_secs(10))
        }
        Operation::ReadImportJob { id } => {
            url.set_path(&job_path(&id)?);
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
            url.set_path(&format!("{}/{suffix}", job_path(&id)?));
            client.post(url).timeout(Duration::from_secs(15))
        }
    };
    let response = request.send().await.map_err(|error| {
        if error.is_timeout() {
            "サーバーからの応答がタイムアウトしました。"
        } else {
            "Mujicaサーバーに接続できません。URLとネットワークを確認してください。"
        }
    })?;
    let status = response.status();
    if status == reqwest::StatusCode::NO_CONTENT {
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
