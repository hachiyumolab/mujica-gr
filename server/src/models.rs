use serde::{Deserialize, Serialize};

#[derive(Debug, Deserialize)]
pub struct ImportTrackRequest {
    /// Qi Drive の保存ルートからの相対パス。
    pub path: String,
}

#[derive(Debug, Deserialize)]
pub struct BatchImportRequest {
    pub paths: Vec<String>,
}

#[derive(Debug, Serialize)]
pub struct BatchImportItem {
    pub path: String,
    pub track: Option<Track>,
    pub error: Option<BatchImportError>,
}

#[derive(Debug, Serialize)]
pub struct BatchImportError {
    pub status: u16,
    pub code: &'static str,
    pub message: String,
}

#[derive(Debug, Serialize)]
pub struct BatchImportResponse {
    pub items: Vec<BatchImportItem>,
    pub imported: usize,
    pub failed: usize,
}

#[derive(Debug, Serialize)]
pub struct Track {
    pub id: String,
    pub source_path: String,
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album_artist: Option<String>,
    pub album: Option<String>,
    pub genre: Option<String>,
    pub year: Option<u32>,
    pub track_number: Option<u32>,
    pub disc_number: Option<u32>,
    pub duration_ms: u64,
    pub format: String,
    pub bitrate_kbps: Option<u32>,
    pub sample_rate_hz: Option<u32>,
    pub channels: Option<u8>,
    pub file_size: u64,
    pub added_at: String,
    pub updated_at: String,
    pub source_missing: bool,
    pub has_cover: bool,
    // 内容のハッシュ（SHA-256 の 16 進数）。取り込みのときに計算する。まだ無い曲は null
    pub content_hash: Option<String>,
    // ジャケット画像の指紋（画像の SHA-256 の先頭 16 文字）。同じ絵の曲を見分けて、
    // アルバムにジャケットが何種類あるかを知るのに使う。ジャケットの無い曲は null
    pub cover_hash: Option<String>,
    // 作曲者（タグの文字のまま）。無い曲・まだ取り込み直していない曲は null
    pub composer: Option<String>,
}

// 同期の一覧（端末とサーバーの比べ合わせ用）の曲。
#[derive(Debug, Serialize)]
pub struct SyncTrack {
    pub id: String,
    pub source_path: String,
    pub content_hash: Option<String>,
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album_artist: Option<String>,
    pub album: Option<String>,
    pub updated_at: String,
}

// 同期の一覧のプレイリスト（track_ids は並び順どおり）。
#[derive(Debug, Serialize)]
pub struct SyncPlaylist {
    pub id: String,
    pub name: String,
    pub updated_at: String,
    pub track_ids: Vec<String>,
}

#[derive(Debug, Serialize)]
pub struct SyncManifest {
    pub tracks: Vec<SyncTrack>,
    pub playlists: Vec<SyncPlaylist>,
    // 次のページを取るための印（この ID より後の曲を続けて取る）。最後のページは null
    pub next_after: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct TrackList {
    pub items: Vec<Track>,
    pub total: u64,
    pub limit: u32,
    pub offset: u64,
}

#[derive(Debug, Serialize)]
pub struct Health {
    pub service: &'static str,
    pub version: &'static str,
}
