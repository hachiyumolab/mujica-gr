// 端末からの音声のアップロード（F18・F24）。
// 送られた音声を音楽フォルダに書き込み（同じ名前があれば名前を変える）、そのまま曲としてカタログに登録する。
// 送り先の指定が無いときは、「アルバムアーティスト／アルバム／曲」のフォルダに自動で振り分ける。

use axum::body::Body;
use axum::extract::{Query, State};
use axum::http::StatusCode;
use axum::Json;
use serde::Deserialize;

use crate::api::{import_source_path, normalize_source_path, AppState};
use crate::database;
use crate::error::ApiError;
use crate::models::Track;

// 1 回のアップロードの上限（これを超える音声は受け付けない）
const MAX_UPLOAD_BYTES: usize = 512 * 1024 * 1024;

#[derive(Deserialize)]
pub(crate) struct UploadQuery {
    // 送り先のフォルダ（保存ルートからの相対パス。空ならサーバーがタグから決める）
    #[serde(default)]
    folder: String,
    // 保存するファイル名（フォルダの中の名前。`/` を含まない）
    name: String,
}

// 送り先を確かめる。戻り値は（フォルダ, ファイル名）。
// フォルダは前後の `/` を取り除いて正規化し、ファイル名は 1 つの名前だけを受け付ける。
pub(crate) fn checked_destination(folder: &str, name: &str) -> Result<(String, String), ApiError> {
    let folder = folder.trim_matches('/');
    let folder = if folder.is_empty() {
        String::new()
    } else {
        normalize_source_path(folder)?
    };
    let bad_name = name.trim().is_empty()
        || name.contains('/')
        || name.contains('\\')
        || name.contains('\0')
        || name == "."
        || name == "..";
    if bad_name {
        return Err(ApiError::bad_request(
            "invalid_upload_name",
            "ファイル名が正しくありません（フォルダの区切りや「.」「..」は使えません）",
        ));
    }
    Ok((folder, name.to_string()))
}

// フォルダとファイル名から、保存先の相対パスを作る（ルートなら名前だけ）。
pub(crate) fn joined_path(folder: &str, name: &str) -> String {
    if folder.is_empty() {
        name.to_string()
    } else {
        format!("{folder}/{name}")
    }
}

const UNKNOWN_ARTIST: &str = "不明なアーティスト";
const UNKNOWN_ALBUM: &str = "不明なアルバム";
// フォルダ名の長さの上限（バイト数。多くのファイルシステムの上限 255 より余裕を持たせる）
const MAX_FOLDER_BYTES: usize = 180;

// タグの値を、フォルダ名 1 つに使える形にする。使えない文字は `_` に置き換え、残るものが無ければ None。
fn folder_name(value: Option<&str>) -> Option<String> {
    let replaced: String = value?
        .chars()
        .map(|c| if c.is_control() || r#"/\:*?"<>|"#.contains(c) { '_' } else { c })
        .collect();
    // 先頭の「.」は隠しフォルダになり、末尾の「.」と空白は Windows で扱えないので、取り除く
    let mut name = replaced.trim().trim_start_matches('.').trim_start().to_string();
    while name.len() > MAX_FOLDER_BYTES {
        name.pop();
    }
    let name = name.trim_end_matches(['.', ' ']).to_string();
    (!name.is_empty()).then_some(name)
}

// アルバムの同じ判定に使うアーティスト（アルバムアーティスト。無ければアーティスト。F19）
fn album_owner<'a>(album_artist: Option<&'a str>, artist: Option<&'a str>) -> &'a str {
    album_artist
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .or(artist.map(str::trim))
        .unwrap_or("")
}

// タグから決める置き場所（アルバムアーティスト／アルバム）
fn tag_folder(album_artist: Option<&str>, artist: Option<&str>, album: Option<&str>) -> String {
    let owner = folder_name(Some(album_owner(album_artist, artist))).unwrap_or_else(|| UNKNOWN_ARTIST.into());
    let album = folder_name(album).unwrap_or_else(|| UNKNOWN_ALBUM.into());
    format!("{owner}/{album}")
}

// 同じアルバムの曲がもうあるフォルダ（曲が一番多いもの）。音楽フォルダの直下・振り分け先の直下と、参照切れの曲は数えない。
// アルバム名の無い曲は、どのアルバムか分からないので、探さない
fn existing_album_folder(db: &std::path::Path, base: &str, album_artist: Option<&str>, artist: Option<&str>, album: Option<&str>) -> Result<Option<String>, ApiError> {
    let Some(album) = album.map(str::trim).filter(|v| !v.is_empty()) else {
        return Ok(None);
    };
    let owner = album_owner(album_artist, artist);
    let failed = |e: rusqlite::Error| ApiError::internal(format!("アルバムの置き場所を調べられません: {e}"));
    let connection = database::open(db)?;
    let mut statement = connection
        .prepare("SELECT source_path, album_artist, artist FROM tracks WHERE trim(album) = ?1 AND source_missing = 0 ORDER BY source_path")
        .map_err(failed)?;
    let rows = statement
        .query_map([album], |row| Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?, row.get::<_, Option<String>>(2)?)))
        .map_err(failed)?;
    let mut counts = std::collections::BTreeMap::<String, usize>::new();
    for row in rows {
        let (path, other_album_artist, other_artist) = row.map_err(failed)?;
        if album_owner(other_album_artist.as_deref(), other_artist.as_deref()) != owner {
            continue;
        }
        if let Some((folder, _)) = path.rsplit_once('/').filter(|(folder, _)| *folder != base) {
            *counts.entry(folder.to_string()).or_default() += 1;
        }
    }
    // 同じ数なら、名前の順で先のフォルダにする（毎回同じ結果にする）
    Ok(counts.into_iter().rev().max_by_key(|(_, count)| *count).map(|(folder, _)| folder))
}

// 送られた中身のタグを読んで、置き場所を決める。音声として読めなければ、ここで断る（音楽フォルダには何も書かない）。
fn organized_folder(db: &std::path::Path, base: &str, name: &str, bytes: &[u8]) -> Result<String, ApiError> {
    let failed = |e: std::io::Error| ApiError::internal(format!("一時ファイルを作れません: {e}"));
    // タグの読み取りは拡張子も手がかりにするので、一時ファイルにも同じ拡張子を付ける
    let suffix = std::path::Path::new(name)
        .extension()
        .map(|e| format!(".{}", e.to_string_lossy()))
        .unwrap_or_default();
    let mut temp = tempfile::Builder::new().suffix(&suffix).tempfile().map_err(failed)?;
    std::io::Write::write_all(&mut temp, bytes).map_err(failed)?;
    let meta = crate::metadata::read(temp.path())?;
    let (album_artist, artist, album) = (meta.album_artist.as_deref(), meta.artist.as_deref(), meta.album.as_deref());
    Ok(match existing_album_folder(db, base, album_artist, artist, album)? {
        Some(folder) => folder,
        None => joined_path(base, &tag_folder(album_artist, artist, album)),
    })
}

// 端末から届いた音声を保存し、カタログに登録する（`PUT /api/v1/library/upload?folder=&name=`）。
// 応答は登録された曲。同じ名前があれば、保存名（名前が変わったもの）で登録する。
pub(crate) async fn upload_track(
    State(state): State<AppState>,
    Query(query): Query<UploadQuery>,
    body: Body,
) -> Result<(StatusCode, Json<Track>), ApiError> {
    let (folder, name) = checked_destination(&query.folder, &query.name)?;

    // 先に中身を読み、同じ内容（ハッシュ）の曲がもうあれば、保存せずにその曲を返す（同じ曲を二つ作らない）
    let bytes = axum::body::to_bytes(body, MAX_UPLOAD_BYTES)
        .await
        .map_err(|e| ApiError::bad_request("upload_unreadable", format!("音声を受け取れません: {e}")))?;
    let content_hash = {
        use sha2::Digest;
        let mut hasher = sha2::Sha256::new();
        hasher.update(&bytes);
        crate::api::hex_digest(hasher)
    };
    let db = state.database_path.clone();
    let lookup = content_hash.clone();
    let existing = tokio::task::spawn_blocking(move || database::find_by_content_hash(&db, &lookup))
        .await
        .map_err(|e| ApiError::internal(format!("重複の確認が中断されました: {e}")))??;
    if let Some(track) = existing.into_iter().next() {
        return Ok((StatusCode::OK, Json(track)));
    }

    // 送り先を決める。指定があればそのフォルダ、無ければタグから。どちらの場合も、音声として読めるかを先に確かめる
    let db = state.database_path.clone();
    let (organized, bytes) = {
        let (name, requested) = (name.clone(), folder);
        let base = state.music.upload_dir().to_string();
        tokio::task::spawn_blocking(move || {
            let organized = organized_folder(&db, &base, &name, &bytes)?;
            // 指定なしと、振り分け先そのものの指定は、振り分ける
            let folder = if requested.is_empty() || requested == base { organized } else { requested };
            Ok::<_, ApiError>((folder, bytes))
        })
        .await
        .map_err(|e| ApiError::internal(format!("タグの読み取りが中断されました: {e}")))??
    };
    let folder = organized;

    let music = state.music.clone();
    let (target_folder, target_name) = (folder.clone(), name.clone());
    let saved_name = tokio::task::spawn_blocking(move || music.write_new(&target_folder, &target_name, &bytes))
        .await
        .map_err(|e| ApiError::internal(format!("音声の保存が中断されました: {e}")))??;
    let saved_path = joined_path(&folder, &saved_name);
    let track = import_source_path(state, saved_path, None).await?;
    Ok((StatusCode::CREATED, Json(track)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn destination_accepts_root_and_nested_folders() {
        assert_eq!(
            checked_destination("", "a.flac").unwrap(),
            (String::new(), "a.flac".to_string())
        );
        assert_eq!(
            checked_destination("/音楽/夏/", "海.flac").unwrap(),
            ("音楽/夏".to_string(), "海.flac".to_string())
        );
    }

    #[test]
    fn destination_rejects_bad_names_and_bad_folders() {
        for name in ["", "  ", "a/b.flac", "..", ".", "a\\b.flac", "x\0y"] {
            assert!(checked_destination("", name).is_err(), "{name:?}");
        }
        assert!(checked_destination("a//b", "x.flac").is_err());
        assert!(checked_destination("a/../b", "x.flac").is_err());
    }

    #[test]
    fn joined_path_uses_the_folder_only_when_present() {
        assert_eq!(joined_path("", "a.flac"), "a.flac");
        assert_eq!(joined_path("音楽/夏", "海.flac"), "音楽/夏/海.flac");
    }

    // 無音の WAV（8kHz・8bit・モノラル）。タグ読み取りが通る最小の音声として使う。
    fn silent_wav(seconds: u32) -> Vec<u8> {
        let frames = 8000 * seconds;
        let mut bytes = Vec::with_capacity(44 + frames as usize);
        bytes.extend_from_slice(b"RIFF");
        bytes.extend_from_slice(&(36 + frames).to_le_bytes());
        bytes.extend_from_slice(b"WAVEfmt ");
        bytes.extend_from_slice(&16u32.to_le_bytes());
        bytes.extend_from_slice(&1u16.to_le_bytes()); // PCM
        bytes.extend_from_slice(&1u16.to_le_bytes()); // モノラル
        bytes.extend_from_slice(&8000u32.to_le_bytes());
        bytes.extend_from_slice(&8000u32.to_le_bytes());
        bytes.extend_from_slice(&1u16.to_le_bytes());
        bytes.extend_from_slice(&8u16.to_le_bytes());
        bytes.extend_from_slice(b"data");
        bytes.extend_from_slice(&frames.to_le_bytes());
        bytes.resize(bytes.len() + frames as usize, 128);
        bytes
    }

    // 試験用の音楽フォルダとカタログ
    fn workspace() -> (tempfile::TempDir, std::path::PathBuf, AppState) {
        let dir = tempfile::tempdir().unwrap();
        let music = dir.path().join("music");
        std::fs::create_dir_all(&music).unwrap();
        let db = dir.path().join("catalog.sqlite");
        crate::database::initialize(&db).unwrap();
        let state = AppState {
            database_path: std::sync::Arc::new(db),
            music: std::sync::Arc::new(crate::music::MusicDir::open(&music).unwrap()),
        };
        (dir, music, state)
    }

    #[tokio::test]
    async fn upload_stores_the_file_in_the_music_folder_then_registers_it_with_its_hash() {
        let (_dir, music, state) = workspace();
        let wav = silent_wav(1);
        let expected_hash = {
            use sha2::Digest;
            let mut hasher = sha2::Sha256::new();
            hasher.update(&wav);
            crate::api::hex_digest(hasher)
        };
        let (status, Json(track)) = upload_track(
            State(state),
            Query(UploadQuery { folder: "音楽/夏".into(), name: "無音.wav".into() }),
            Body::from(wav.clone()),
        )
        .await
        .unwrap();

        assert_eq!(status, StatusCode::CREATED);
        assert_eq!(track.source_path, "音楽/夏/無音.wav");
        assert_eq!(track.content_hash.as_deref(), Some(expected_hash.as_str()));
        // 音楽フォルダに、送ったものと同じ中身で書かれている（途中のフォルダも作られる）
        assert_eq!(std::fs::read(music.join("音楽/夏/無音.wav")).unwrap(), wav);
        // 書きかけの一時ファイルは残らない
        let names: Vec<_> = std::fs::read_dir(music.join("音楽/夏")).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
        assert_eq!(names, vec!["無音.wav".to_string()]);
    }

    #[tokio::test]
    async fn upload_of_the_same_content_returns_the_existing_track_without_storing_again() {
        let (_dir, music, state) = workspace();
        let wav = silent_wav(1);
        let query = |name: &str| UploadQuery { folder: "音楽".into(), name: name.into() };

        let (first_status, Json(first)) = upload_track(State(state.clone()), Query(query("無音.wav")), Body::from(wav.clone()))
            .await
            .unwrap();
        assert_eq!(first_status, StatusCode::CREATED);

        // 同じ中身をもう一度送ると（名前が違っても）、保存せず既存の曲を 200 で返す
        let (second_status, Json(second)) = upload_track(State(state), Query(query("別名.wav")), Body::from(wav))
            .await
            .unwrap();
        assert_eq!(second_status, StatusCode::OK);
        assert_eq!(second.id, first.id);
        assert!(!music.join("音楽/別名.wav").exists(), "同じ曲は二つ作らない");
    }

    #[tokio::test]
    async fn upload_with_a_taken_name_keeps_both_files_and_registers_the_numbered_one() {
        let (_dir, music, state) = workspace();
        std::fs::create_dir_all(music.join("音楽")).unwrap();
        std::fs::write(music.join("音楽/無音.wav"), b"existing").unwrap();

        let (status, Json(track)) = upload_track(
            State(state),
            Query(UploadQuery { folder: "音楽".into(), name: "無音.wav".into() }),
            Body::from(silent_wav(1)),
        )
        .await
        .unwrap();
        assert_eq!(status, StatusCode::CREATED);
        // 同じ名前の別のファイルは上書きせず、番号を付けた名前で保存して登録する
        assert_eq!(track.source_path, "音楽/無音 (1).wav");
        assert_eq!(std::fs::read(music.join("音楽/無音.wav")).unwrap(), b"existing");
        assert!(music.join("音楽/無音 (1).wav").exists());
    }

    #[tokio::test]
    async fn upload_that_cannot_be_read_as_audio_is_reported() {
        let (_dir, _music, state) = workspace();
        let result = upload_track(
            State(state),
            Query(UploadQuery { folder: String::new(), name: "memo.wav".into() }),
            Body::from("not audio"),
        )
        .await;
        assert!(result.is_err(), "音声として読めなければ、登録に失敗する");
        assert_eq!(std::fs::read_dir(&_music).unwrap().count(), 0, "音楽フォルダには何も残さない");
    }

    #[test]
    fn tag_folder_follows_album_artist_then_artist_then_unknown() {
        assert_eq!(tag_folder(Some("楽団"), Some("歌手"), Some("夏")), "楽団/夏");
        assert_eq!(tag_folder(Some("  "), Some("歌手"), Some("夏")), "歌手/夏");
        assert_eq!(tag_folder(None, None, None), "不明なアーティスト/不明なアルバム");
    }

    #[test]
    fn tag_folder_cannot_leave_the_music_folder() {
        assert_eq!(tag_folder(None, Some("A/C:D*?"), Some("../..")), "A_C_D__/_");
        assert_eq!(tag_folder(None, Some(".."), Some(". 夏 .")), "不明なアーティスト/夏");
        let long = tag_folder(None, Some(&"あ".repeat(200)), Some("a"));
        assert!(long.split('/').next().unwrap().len() <= MAX_FOLDER_BYTES);
    }

    // 送り先を指定しないと、タグの無い曲は「不明な〜」のフォルダに入る
    #[tokio::test]
    async fn upload_without_a_folder_is_organized_by_tags() {
        let (_dir, music, state) = workspace();
        let (_, Json(track)) = upload_track(
            State(state),
            Query(UploadQuery { folder: String::new(), name: "無音.wav".into() }),
            Body::from(silent_wav(1)),
        )
        .await
        .unwrap();
        assert_eq!(track.source_path, "不明なアーティスト/不明なアルバム/無音.wav");
        assert!(music.join(&track.source_path).exists());
    }

    // 振り分け先を決めたサーバーでは、その中に分ける（指定なしでも、振り分け先を指定されても）
    #[tokio::test]
    async fn upload_is_organized_inside_the_upload_dir() {
        let (_dir, music, mut state) = workspace();
        state.music = std::sync::Arc::new(crate::music::MusicDir::open(&music).unwrap().with_upload_dir("/Music/").unwrap());
        for (folder, seconds) in [("", 1), ("Music", 2)] {
            let (_, Json(track)) = upload_track(
                State(state.clone()),
                Query(UploadQuery { folder: folder.into(), name: format!("{seconds}.wav") }),
                Body::from(silent_wav(seconds)),
            )
            .await
            .unwrap();
            assert_eq!(track.source_path, format!("Music/不明なアーティスト/不明なアルバム/{seconds}.wav"));
        }
        assert!(crate::music::MusicDir::open(&music).unwrap().with_upload_dir("../外").is_err());
    }

    // 同じアルバムの曲があるフォルダを、タグから作る名前より優先する（アルバムを 2 か所に分けない）
    #[tokio::test]
    async fn existing_album_folder_wins_over_the_tag_name() {
        let (_dir, _music, state) = workspace();
        let (_, Json(track)) = upload_track(
            State(state.clone()),
            Query(UploadQuery { folder: "昔の整理/夏".into(), name: "1.wav".into() }),
            Body::from(silent_wav(1)),
        )
        .await
        .unwrap();
        let connection = database::open(&state.database_path).unwrap();
        connection.execute("UPDATE tracks SET album = '夏', artist = '歌手' WHERE id = ?1", [&track.id]).unwrap();
        let db = &state.database_path;
        assert_eq!(existing_album_folder(db, "", None, Some("歌手"), Some("夏")).unwrap().as_deref(), Some("昔の整理/夏"));
        assert_eq!(existing_album_folder(db, "", None, Some("別の人"), Some("夏")).unwrap(), None);
        assert_eq!(existing_album_folder(db, "", None, Some("歌手"), None).unwrap(), None);
    }
}
