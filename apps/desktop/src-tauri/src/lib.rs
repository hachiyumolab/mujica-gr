use serde_json::Value;

#[tauri::command]
async fn library_request(
    base_url: String,
    endpoint: String,
    method: String,
    body: Option<Value>,
) -> Result<Value, String> {
    let base = reqwest::Url::parse(&base_url)
        .map_err(|_| "サーバー URL が正しくありません".to_string())?;
    if !matches!(base.scheme(), "http" | "https")
        || base.host_str().is_none()
        || !base.username().is_empty()
        || base.password().is_some()
        || base.query().is_some()
        || base.fragment().is_some()
        || !matches!(base.path(), "" | "/")
    {
        return Err("サーバー URL は http(s)://ホスト:ポート の形式で指定してください".into());
    }
    let allowed = endpoint == "/api/v1/health"
        || endpoint == "/api/v1/history"
        || endpoint.starts_with("/api/v1/source/files?")
        || endpoint.starts_with("/api/v1/library/tracks");
    let path = endpoint.split('?').next().unwrap_or("");
    if !allowed
        || endpoint.contains('#')
        || path.contains('%')
        || path.split('/').any(|part| part == "." || part == "..")
    {
        return Err("指定された操作は利用できません".into());
    }
    let url = base
        .join(&endpoint)
        .map_err(|_| "API の URL が正しくありません".to_string())?;
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_secs(610))
        .build()
        .map_err(|e| e.to_string())?;
    let mut request = match method.as_str() {
        "GET" => client.get(url),
        "POST" => client.post(url),
        "DELETE" => client.delete(url),
        _ => return Err("指定された操作は利用できません".into()),
    };
    if let Some(body) = body {
        request = request.json(&body);
    }
    let response = request
        .send()
        .await
        .map_err(|e| format!("サーバーに接続できません: {e}"))?;
    let status = response.status();
    if status == reqwest::StatusCode::NO_CONTENT {
        return Ok(Value::Null);
    }
    let data: Value = response
        .json()
        .await
        .map_err(|e| format!("サーバー応答を読み取れません: {e}"))?;
    if !status.is_success() {
        return Err(data
            .pointer("/error/message")
            .and_then(Value::as_str)
            .map(str::to_owned)
            .unwrap_or_else(|| format!("サーバーエラー: {status}")));
    }
    Ok(data)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![library_request])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
