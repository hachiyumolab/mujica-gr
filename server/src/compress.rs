//! 文字の応答（曲の一覧などの JSON と、画面の HTML・JavaScript・CSS）を、gzip で小さくして送る。
//! 音声と画像はもう圧縮してあるうえ、音声は途中から読む（Range）ので、触らない。

use axum::http::{header, HeaderMap, StatusCode};
use axum::Router;
use tower_http::compression::predicate::{Predicate, SizeAbove};
use tower_http::compression::CompressionLayer;

/// これより小さい応答は、圧縮しても得がほとんど無い。
const MIN_BYTES: u16 = 1024;

pub fn layer(router: Router) -> Router {
    let is_text = |status: StatusCode, _: axum::http::Version, headers: &HeaderMap, _: &axum::http::Extensions| {
        // 部分応答は、元の中身の位置を指しているので圧縮しない
        status != StatusCode::PARTIAL_CONTENT
            && headers
                .get(header::CONTENT_TYPE)
                .and_then(|value| value.to_str().ok())
                .is_some_and(compressible)
    };
    router.layer(CompressionLayer::new().compress_when(SizeAbove::new(MIN_BYTES).and(is_text)))
}

fn compressible(content_type: &str) -> bool {
    let kind = content_type.split(';').next().unwrap_or("").trim();
    kind.starts_with("text/")
        || matches!(
            kind,
            "application/json" | "application/manifest+json" | "image/svg+xml"
        )
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use axum::http::Request;
    use axum::routing::get;
    use tower::ServiceExt;

    async fn encoding(content_type: &'static str, length: usize, accept: &str) -> Option<String> {
        let app = layer(Router::new().route(
            "/",
            get(move || async move { ([(header::CONTENT_TYPE, content_type)], "a".repeat(length)) }),
        ));
        let request = Request::get("/").header(header::ACCEPT_ENCODING, accept).body(Body::empty()).unwrap();
        let response = app.oneshot(request).await.unwrap();
        response
            .headers()
            .get(header::CONTENT_ENCODING)
            .map(|value| value.to_str().unwrap().to_owned())
    }

    #[tokio::test]
    async fn 文字の応答だけを_頼まれたときに圧縮する() {
        for kind in ["application/json", "text/javascript; charset=utf-8", "application/manifest+json"] {
            assert_eq!(encoding(kind, 4096, "gzip").await.as_deref(), Some("gzip"), "{kind}");
        }
        for kind in ["audio/mpeg", "audio/mp4", "image/jpeg", "application/octet-stream"] {
            assert_eq!(encoding(kind, 4096, "gzip").await, None, "{kind}");
        }
        assert_eq!(encoding("application/json", 100, "gzip").await, None);
        assert_eq!(encoding("application/json", 4096, "identity").await, None);
    }
}
