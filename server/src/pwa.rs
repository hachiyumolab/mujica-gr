//! スマホのホーム画面に入れる画面（PWA）を、API と同じ配信元で配る。
//!
//! `MUJICA_PWA_DIR` に、`npm run build:pwa` で作った `dist-pwa/` を置くと有効になる（指定がなければ、今までどおり API だけ）。
//! 画面と API を同じ配信元にすると、画面は `/api/v1/` へ同じアドレスで届き、別の配信元に許可を出す必要がない。
//! API に当たらなかった GET / HEAD だけがここに来る。

use std::path::{Component, Path, PathBuf};
use std::sync::Arc;

use axum::body::Body;
use axum::extract::Request;
use axum::http::{header, HeaderValue, Method, StatusCode};
use axum::response::Response;
use axum::Router;

/// API を組み立てたルーターに、画面のファイルを配る処理を足す。
pub fn serve(router: Router, dir: PathBuf) -> Router {
    let dir = Arc::new(dir);
    router.fallback(move |request: Request| {
        let dir = Arc::clone(&dir);
        async move { respond(&dir, request.method(), request.uri().path()).await }
    })
}

async fn respond(dir: &Path, method: &Method, path: &str) -> Response {
    let head = method == Method::HEAD;
    if !head && method != Method::GET {
        let mut response = plain(StatusCode::METHOD_NOT_ALLOWED);
        response
            .headers_mut()
            .insert(header::ALLOW, HeaderValue::from_static("GET, HEAD"));
        return response;
    }
    // API の URL が当たらなかったときは、画面の入口ではなく 404 にする（間違いに気づけるように）
    if path == "/api" || path.starts_with("/api/") {
        return plain(StatusCode::NOT_FOUND);
    }
    let Some(relative) = safe_relative(path) else {
        return plain(StatusCode::NOT_FOUND);
    };
    let wanted = if relative.as_os_str().is_empty() {
        PathBuf::from("index.html")
    } else {
        relative
    };
    if let Some(bytes) = read_file(dir, &wanted).await {
        return file_response(&wanted, bytes, head);
    }
    // 拡張子のない URL は、画面の中の行き先として画面の入口を返す。ファイルらしい URL（.js など）は 404
    if wanted.extension().is_none() {
        let index = Path::new("index.html");
        if let Some(bytes) = read_file(dir, index).await {
            return file_response(index, bytes, head);
        }
    }
    plain(StatusCode::NOT_FOUND)
}

/// URL のパスを、配るフォルダの中の相対パスにする。フォルダの外へ出る形（`..`・絶対パス・`\`・`%`）は受け付けない。
fn safe_relative(path: &str) -> Option<PathBuf> {
    let trimmed = path.trim_start_matches('/');
    if trimmed.contains(['\\', '\0', '%']) {
        return None;
    }
    let relative = PathBuf::from(trimmed);
    relative
        .components()
        .all(|part| matches!(part, Component::Normal(_)))
        .then_some(relative)
}

async fn read_file(dir: &Path, relative: &Path) -> Option<Vec<u8>> {
    tokio::fs::read(dir.join(relative)).await.ok()
}

fn file_response(relative: &Path, bytes: Vec<u8>, head: bool) -> Response {
    let length = bytes.len();
    let mut response = Response::new(if head { Body::empty() } else { Body::from(bytes) });
    let headers = response.headers_mut();
    headers.insert(header::CONTENT_TYPE, HeaderValue::from_static(content_type(relative)));
    headers.insert(header::CONTENT_LENGTH, HeaderValue::from(length));
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static(cache_control(relative)));
    headers.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    response
}

fn plain(status: StatusCode) -> Response {
    let mut response = Response::new(Body::empty());
    *response.status_mut() = status;
    response
}

/// ビルドが名前に中身の印を付ける `assets/` の下は、ずっと使い回してよい。
/// 入口（index.html）と service-worker.js は、更新のたびにブラウザーが最新かを確かめられるように、毎回確かめさせる。
fn cache_control(relative: &Path) -> &'static str {
    if relative.starts_with("assets") {
        "public, max-age=31536000, immutable"
    } else {
        "no-cache"
    }
}

fn content_type(relative: &Path) -> &'static str {
    match relative.extension().and_then(|ext| ext.to_str()) {
        Some("html") => "text/html; charset=utf-8",
        Some("js" | "mjs") => "text/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("json" | "map") => "application/json",
        Some("webmanifest") => "application/manifest+json",
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        Some("svg") => "image/svg+xml",
        Some("ico") => "image/x-icon",
        Some("woff2") => "font/woff2",
        Some("woff") => "font/woff",
        Some("txt") => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::routing::get;

    #[test]
    fn フォルダの外へ出る形は受け付けない() {
        assert_eq!(safe_relative("/"), Some(PathBuf::new()));
        assert_eq!(safe_relative("/assets/app-1.js"), Some(PathBuf::from("assets/app-1.js")));
        for bad in ["/../secret", "/assets/../../secret", "/a\\b", "/%2e%2e/secret", "/a\0b", "/./x"] {
            assert_eq!(safe_relative(bad), None, "{bad}");
        }
    }

    #[test]
    fn 種類とキャッシュの決め方() {
        assert_eq!(content_type(Path::new("assets/a.js")), "text/javascript; charset=utf-8");
        assert_eq!(content_type(Path::new("manifest.webmanifest")), "application/manifest+json");
        assert_eq!(content_type(Path::new("icon-192.png")), "image/png");
        assert_eq!(cache_control(Path::new("assets/a-1b2c.js")), "public, max-age=31536000, immutable");
        assert_eq!(cache_control(Path::new("index.html")), "no-cache");
        assert_eq!(cache_control(Path::new("service-worker.js")), "no-cache");
    }

    // 本物のサーバーを立てて、API と画面が同じ配信元で配られることを確かめる
    async fn start(dir: &Path) -> (String, tokio::task::JoinHandle<()>) {
        let api = Router::new().route("/api/v1/health", get(|| async { "api-ok" }));
        let app = serve(api, dir.to_path_buf());
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let task = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        (base, task)
    }

    #[tokio::test]
    async fn 画面と_api_を同じ配信元で配る() {
        let temp = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(temp.path().join("assets")).unwrap();
        std::fs::write(temp.path().join("index.html"), "<html>入口</html>").unwrap();
        std::fs::write(temp.path().join("service-worker.js"), "// sw").unwrap();
        std::fs::write(temp.path().join("assets/app-1.js"), "console.log(1)").unwrap();
        // フォルダの外にあるファイルは、どんな URL でも返さない
        std::fs::write(temp.path().parent().unwrap().join("pwa-outside.txt"), "秘密").unwrap();
        let (base, task) = start(temp.path()).await;
        let client = reqwest::Client::new();
        let get = |path: &str| client.get(format!("{base}{path}")).send();

        // API はそのまま
        assert_eq!(get("/api/v1/health").await.unwrap().text().await.unwrap(), "api-ok");
        // API の URL の間違いは、画面の入口ではなく 404
        assert_eq!(get("/api/v1/nothing").await.unwrap().status(), 404);
        // 入口：/ と、拡張子のない URL
        for path in ["/", "/library/albums"] {
            let response = get(path).await.unwrap();
            assert_eq!(response.status(), 200, "{path}");
            assert_eq!(response.headers()["cache-control"], "no-cache");
            assert_eq!(response.headers()["content-type"], "text/html; charset=utf-8");
            assert_eq!(response.text().await.unwrap(), "<html>入口</html>");
        }
        // service-worker.js は毎回確かめさせ、ビルドの名前付きのファイルは使い回させる
        let worker = get("/service-worker.js").await.unwrap();
        assert_eq!(worker.headers()["cache-control"], "no-cache");
        assert_eq!(worker.text().await.unwrap(), "// sw");
        let asset = get("/assets/app-1.js").await.unwrap();
        assert_eq!(asset.headers()["cache-control"], "public, max-age=31536000, immutable");
        assert_eq!(asset.headers()["x-content-type-options"], "nosniff");
        // 無いファイル（拡張子つき）は 404。フォルダの外は読めない
        assert_eq!(get("/assets/missing.js").await.unwrap().status(), 404);
        assert_eq!(get("/..%2fpwa-outside.txt").await.unwrap().status(), 404);
        // 書き込みの要求は受け付けない。HEAD は中身なしで同じ長さを返す
        let post = client.post(format!("{base}/")).send().await.unwrap();
        assert_eq!(post.status(), 405);
        let head = client.head(format!("{base}/")).send().await.unwrap();
        assert_eq!(head.status(), 200);
        assert_eq!(head.headers()["content-length"], "<html>入口</html>".len().to_string());
        task.abort();
        let _ = std::fs::remove_file(temp.path().parent().unwrap().join("pwa-outside.txt"));
    }
}
