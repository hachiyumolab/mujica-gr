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

#[derive(Debug, Deserialize)]
pub struct TrackLookupRequest {
    pub ids: Vec<String>,
}

#[derive(Debug, Serialize)]
pub struct TrackLookupResponse {
    pub items: Vec<Track>,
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
