use std::path::Path;

use lofty::file::{AudioFile, TaggedFileExt};
use lofty::picture::PictureType;
use lofty::probe::Probe;
use lofty::tag::{Accessor, ItemKey};

use crate::error::ApiError;

#[derive(Debug)]
pub struct AudioMetadata {
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album_artist: Option<String>,
    // 作曲者。複数のときはアーティストと同じく「; 」で区切って書かれている
    pub composer: Option<String>,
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
    pub cover: Option<(&'static str, Vec<u8>)>,
}

// ジャケットとして受け付ける大きさ。高い解像度の画像は 5MB を超えることがある
// （一覧や画面には、縮小した版を配るので、元の画像が大きくても表示は重くならない）
const MAX_COVER_BYTES: usize = 10 * 1024 * 1024;

pub fn read(path: &Path) -> Result<AudioMetadata, ApiError> {
    let tagged = Probe::open(path)
        .map_err(|e| {
            ApiError::unprocessable(
                "unsupported_audio",
                format!("音声形式を判定できません: {e}"),
            )
        })?
        .guess_file_type()
        .map_err(|e| {
            ApiError::unprocessable(
                "unsupported_audio",
                format!("音声形式を判定できません: {e}"),
            )
        })?
        .read()
        .map_err(|e| {
            ApiError::unprocessable(
                "invalid_audio",
                format!("音声ファイルを解析できません: {e}"),
            )
        })?;

    let tag = tagged.primary_tag().or_else(|| tagged.first_tag());
    let cover = tagged
        .tags()
        .iter()
        .flat_map(|tag| tag.pictures())
        .filter_map(|picture| {
            let bytes = picture.data();
            if bytes.len() > MAX_COVER_BYTES {
                return None;
            }
            let mime = cover_mime(bytes)?;
            Some((picture.pic_type() != PictureType::CoverFront, mime, bytes))
        })
        .min_by_key(|(other, _, _)| *other)
        .map(|(_, mime, bytes)| (mime, bytes.to_vec()));
    let properties = tagged.properties();
    let file_size = std::fs::metadata(path)
        .map_err(|e| ApiError::internal(format!("一時ファイル情報を読めません: {e}")))?
        .len();

    Ok(AudioMetadata {
        title: tag.and_then(|value| value.title().map(|text| text.into_owned())),
        artist: tag.and_then(|value| value.artist().map(|text| text.into_owned())),
        album_artist: tag
            .and_then(|value| value.get_string(ItemKey::AlbumArtist).map(str::to_owned)),
        composer: tag.and_then(|value| value.get_string(ItemKey::Composer).map(str::to_owned)),
        album: tag.and_then(|value| value.album().map(|text| text.into_owned())),
        genre: tag.and_then(|value| value.genre().map(|text| text.into_owned())),
        year: tag.and_then(|value| {
            value.date().map(|date| u32::from(date.year)).or_else(|| {
                [ItemKey::Year, ItemKey::ReleaseDate]
                    .into_iter()
                    .filter_map(|key| value.get_string(key))
                    .find_map(|text| text.trim().get(..4)?.parse().ok())
            })
        }),
        track_number: tag.and_then(|value| value.track()),
        disc_number: tag.and_then(|value| value.disk()),
        duration_ms: properties.duration().as_millis().min(u128::from(u64::MAX)) as u64,
        format: format!("{:?}", tagged.file_type()),
        bitrate_kbps: properties.overall_bitrate(),
        sample_rate_hz: properties.sample_rate(),
        channels: properties.channels(),
        file_size,
        cover,
    })
}

// 埋め込みジャケットの画像の種類を、中身の先頭の印（マジックナンバー）で決める。
// タグに書かれた種類（MIME）は見ない。タグを付けるソフトが間違えることがあり
// （例：中身は JPEG なのに「image/png」と書く）、それを理由に捨てると、ジャケットが出ない曲が増えるため。
// JPEG と PNG 以外は、ブラウザで表示できるとは限らないので受け付けない。
pub fn cover_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        Some("image/jpeg")
    } else if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::cover_mime;

    #[test]
    fn cover_type_is_decided_by_the_image_bytes() {
        assert_eq!(cover_mime(&[0xff, 0xd8, 0xff, 0xe0, 0, 0]), Some("image/jpeg"));
        assert_eq!(cover_mime(b"\x89PNG\r\n\x1a\n\0\0"), Some("image/png"));
    }

    #[test]
    fn other_or_broken_images_are_not_used() {
        // GIF・WebP・壊れたデータ・空は、表示できるとは限らないので使わない
        assert_eq!(cover_mime(b"GIF89a"), None);
        assert_eq!(cover_mime(b"RIFF\0\0\0\0WEBP"), None);
        assert_eq!(cover_mime(&[0xff, 0xd8]), None);
        assert_eq!(cover_mime(&[]), None);
    }
}
