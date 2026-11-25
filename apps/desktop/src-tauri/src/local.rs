// 端末だけで動くライブラリ（F17）の中身。サーバーには接続しない。
// 端末のフォルダから選んだ音声を取り込み（タグと内容のハッシュを読む）、端末の SQLite に保存する。
// Tauri に依存しない（画面用の受け口は lib.rs に書く）。

use std::io::Read;
use std::path::Path;

use lofty::file::{AudioFile, TaggedFileExt};
use lofty::probe::Probe;
use lofty::tag::{Accessor, ItemKey};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use sha2::{Digest, Sha256};

// 端末のライブラリの 1 曲。id は内容のハッシュ（同じ内容の音声は一つの曲になる）。
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct LocalTrack {
    pub id: String,
    pub path: String,
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album_artist: Option<String>,
    pub album: Option<String>,
    pub genre: Option<String>,
    pub duration_ms: u64,
    pub format: String,
    pub file_size: u64,
    pub content_hash: String,
}

// 端末のプレイリスト（名前と、並び順どおりの曲 ID）。
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct LocalPlaylist {
    pub id: String,
    pub name: String,
    pub track_ids: Vec<String>,
}

// ファイルのタグと音声の情報（サーバーの読み取りと同じ項目）。
#[derive(Debug, PartialEq)]
pub struct LocalMeta {
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album_artist: Option<String>,
    pub album: Option<String>,
    pub genre: Option<String>,
    pub duration_ms: u64,
    pub format: String,
    pub file_size: u64,
}

// 端末のライブラリの DB を開く（無ければ作る）。
pub fn open(db: &Path) -> Result<Connection, String> {
    let connection = Connection::open(db).map_err(|e| format!("ライブラリを開けません: {e}"))?;
    connection
        .execute_batch(
            "PRAGMA foreign_keys = ON;
             CREATE TABLE IF NOT EXISTS tracks (
                 id TEXT PRIMARY KEY NOT NULL,
                 path TEXT NOT NULL UNIQUE,
                 content_hash TEXT NOT NULL,
                 title TEXT,
                 artist TEXT,
                 album_artist TEXT,
                 album TEXT,
                 genre TEXT,
                 duration_ms INTEGER NOT NULL,
                 format TEXT NOT NULL,
                 file_size INTEGER NOT NULL,
                 added_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
             );
             CREATE INDEX IF NOT EXISTS tracks_hash ON tracks(content_hash);
             CREATE TABLE IF NOT EXISTS playlists (
                 id TEXT PRIMARY KEY NOT NULL,
                 name TEXT NOT NULL,
                 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
             );
             CREATE TABLE IF NOT EXISTS playlist_entries (
                 playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
                 position INTEGER NOT NULL,
                 track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
                 PRIMARY KEY (playlist_id, position)
             );",
        )
        .map_err(|e| format!("ライブラリを準備できません: {e}"))?;
    Ok(connection)
}

// ファイルの内容の SHA-256（16 進数・小文字）。大きいファイルも読みながら計算する。
pub fn content_hash(path: &Path) -> Result<String, String> {
    let mut file = std::fs::File::open(path).map_err(|e| format!("ファイルを開けません: {e}"))?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0u8; 64 * 1024];
    loop {
        let read = file.read(&mut buffer).map_err(|e| format!("ファイルを読めません: {e}"))?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    Ok(hasher.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

// ファイルのタグと音声の情報を読む。音声として読めないファイルは Err。
pub fn read_meta(path: &Path) -> Result<LocalMeta, String> {
    let tagged = Probe::open(path)
        .map_err(|e| format!("音声形式を判定できません: {e}"))?
        .guess_file_type()
        .map_err(|e| format!("音声形式を判定できません: {e}"))?
        .read()
        .map_err(|e| format!("音声ファイルを解析できません: {e}"))?;
    let tag = tagged.primary_tag().or_else(|| tagged.first_tag());
    let properties = tagged.properties();
    let file_size = std::fs::metadata(path)
        .map_err(|e| format!("ファイル情報を読めません: {e}"))?
        .len();
    Ok(LocalMeta {
        title: tag.and_then(|t| t.title().map(|s| s.into_owned())),
        artist: tag.and_then(|t| t.artist().map(|s| s.into_owned())),
        album_artist: tag.and_then(|t| t.get_string(ItemKey::AlbumArtist).map(str::to_owned)),
        album: tag.and_then(|t| t.album().map(|s| s.into_owned())),
        genre: tag.and_then(|t| t.genre().map(|s| s.into_owned())),
        duration_ms: properties.duration().as_millis().min(u128::from(u64::MAX)) as u64,
        format: format!("{:?}", tagged.file_type()),
        file_size,
    })
}

// 音声ファイルを一曲ずつ取り込む。同じ内容（ハッシュ）が既にあれば、増やさず既存の曲を返す。
pub fn import_file(connection: &Connection, path: &Path) -> Result<LocalTrack, String> {
    let hash = content_hash(path)?;
    if let Some(existing) = find_by_hash(connection, &hash)? {
        return Ok(existing);
    }
    let meta = read_meta(path)?;
    let location = path.to_string_lossy().into_owned();
    connection
        .execute(
            "INSERT INTO tracks (id, path, content_hash, title, artist, album_artist, album, genre, duration_ms, format, file_size)
             VALUES (?1, ?2, ?1, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            params![
                hash,
                location,
                meta.title,
                meta.artist,
                meta.album_artist,
                meta.album,
                meta.genre,
                meta.duration_ms as i64,
                meta.format,
                meta.file_size as i64,
            ],
        )
        .map_err(|e| format!("曲を登録できません: {e}"))?;
    find_by_hash(connection, &hash)?.ok_or_else(|| "登録した曲が見つかりません".to_string())
}

fn find_by_hash(connection: &Connection, hash: &str) -> Result<Option<LocalTrack>, String> {
    connection
        .query_row(
            "SELECT id, path, title, artist, album_artist, album, genre, duration_ms, format, file_size, content_hash
             FROM tracks WHERE content_hash = ?1 ORDER BY added_at, path LIMIT 1",
            [hash],
            row_to_track,
        )
        .optional()
        .map_err(|e| format!("曲を探せません: {e}"))
}

fn row_to_track(row: &rusqlite::Row<'_>) -> rusqlite::Result<LocalTrack> {
    Ok(LocalTrack {
        id: row.get(0)?,
        path: row.get(1)?,
        title: row.get(2)?,
        artist: row.get(3)?,
        album_artist: row.get(4)?,
        album: row.get(5)?,
        genre: row.get(6)?,
        duration_ms: row.get::<_, i64>(7)? as u64,
        format: row.get(8)?,
        file_size: row.get::<_, i64>(9)? as u64,
        content_hash: row.get(10)?,
    })
}

// 曲の一覧。q が空でなければ、タイトル・アーティスト・アルバム・パスに含むものだけ（大文字小文字は区別しない）。
pub fn list_tracks(connection: &Connection, q: &str) -> Result<Vec<LocalTrack>, String> {
    let needle = format!("%{}%", q.trim().to_lowercase());
    let mut statement = connection
        .prepare(
            "SELECT id, path, title, artist, album_artist, album, genre, duration_ms, format, file_size, content_hash
             FROM tracks
             WHERE ?1 = '%%' OR lower(COALESCE(title, '')) LIKE ?1 OR lower(COALESCE(artist, '')) LIKE ?1
                OR lower(COALESCE(album, '')) LIKE ?1 OR lower(COALESCE(album_artist, '')) LIKE ?1
                OR lower(path) LIKE ?1
             ORDER BY COALESCE(album_artist, artist, ''), COALESCE(album, ''), title, path",
        )
        .map_err(|e| format!("曲一覧を準備できません: {e}"))?;
    let rows = statement
        .query_map([needle], row_to_track)
        .map_err(|e| format!("曲一覧を取得できません: {e}"))?;
    rows.map(|row| row.map_err(|e| format!("曲情報を読めません: {e}")))
        .collect()
}

// プレイリストを作る。id は作った時刻と名前から決める（同じ名前でも別のプレイリストになる）。
pub fn create_playlist(connection: &Connection, name: &str) -> Result<LocalPlaylist, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() || trimmed.chars().count() > 200 {
        return Err("名前は 1〜200 文字で指定してください".to_string());
    }
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let id = format!("pl-{nanos:x}");
    connection
        .execute(
            "INSERT INTO playlists (id, name) VALUES (?1, ?2)",
            params![id, trimmed],
        )
        .map_err(|e| format!("プレイリストを作れません: {e}"))?;
    Ok(LocalPlaylist {
        id,
        name: trimmed.to_string(),
        track_ids: Vec::new(),
    })
}

// プレイリストの曲を、指定の並びに置き換える。存在しない曲 ID は拒否する。
pub fn set_playlist_tracks(connection: &Connection, id: &str, track_ids: &[String]) -> Result<(), String> {
    let transaction = connection
        .unchecked_transaction()
        .map_err(|e| format!("保存を始められません: {e}"))?;
    transaction
        .execute("DELETE FROM playlist_entries WHERE playlist_id = ?1", [id])
        .map_err(|e| format!("プレイリストを更新できません: {e}"))?;
    for (position, track_id) in track_ids.iter().enumerate() {
        transaction
            .execute(
                "INSERT INTO playlist_entries (playlist_id, position, track_id) VALUES (?1, ?2, ?3)",
                params![id, position as i64, track_id],
            )
            .map_err(|e| format!("曲を入れられません（端末にない曲かもしれません）: {e}"))?;
    }
    transaction
        .commit()
        .map_err(|e| format!("プレイリストを保存できません: {e}"))
}

// プレイリストの一覧（作った順）。
pub fn list_playlists(connection: &Connection) -> Result<Vec<LocalPlaylist>, String> {
    let mut statement = connection
        .prepare("SELECT id, name FROM playlists ORDER BY created_at, id")
        .map_err(|e| format!("プレイリストを準備できません: {e}"))?;
    let heads = statement
        .query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))
        .map_err(|e| format!("プレイリストを取得できません: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("プレイリストを読めません: {e}"))?;
    let mut entries = connection
        .prepare("SELECT track_id FROM playlist_entries WHERE playlist_id = ?1 ORDER BY position")
        .map_err(|e| format!("プレイリストを準備できません: {e}"))?;
    let mut playlists = Vec::with_capacity(heads.len());
    for (id, name) in heads {
        let track_ids = entries
            .query_map([&id], |row| row.get::<_, String>(0))
            .map_err(|e| format!("プレイリストの曲を取得できません: {e}"))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("プレイリストの曲を読めません: {e}"))?;
        playlists.push(LocalPlaylist {
            id,
            name,
            track_ids,
        });
    }
    Ok(playlists)
}

#[cfg(test)]
mod tests {
    use super::*;

    // 無音の WAV（8kHz・8bit・モノラル）。タグ読み取りが通る最小の音声。
    fn silent_wav(seconds: u32, extra: u8) -> Vec<u8> {
        let frames = 8000 * seconds;
        let mut bytes = Vec::new();
        bytes.extend_from_slice(b"RIFF");
        bytes.extend_from_slice(&(36 + frames).to_le_bytes());
        bytes.extend_from_slice(b"WAVEfmt ");
        bytes.extend_from_slice(&16u32.to_le_bytes());
        bytes.extend_from_slice(&1u16.to_le_bytes());
        bytes.extend_from_slice(&1u16.to_le_bytes());
        bytes.extend_from_slice(&8000u32.to_le_bytes());
        bytes.extend_from_slice(&8000u32.to_le_bytes());
        bytes.extend_from_slice(&1u16.to_le_bytes());
        bytes.extend_from_slice(&8u16.to_le_bytes());
        bytes.extend_from_slice(b"data");
        bytes.extend_from_slice(&frames.to_le_bytes());
        bytes.resize(bytes.len() + frames as usize, 128);
        // 同じ長さでも内容が違うように、末尾の 1 バイトで区別する
        *bytes.last_mut().unwrap() = extra;
        bytes
    }

    fn setup() -> (tempfile::TempDir, Connection) {
        let dir = tempfile::tempdir().unwrap();
        let connection = open(&dir.path().join("library.sqlite")).unwrap();
        (dir, connection)
    }

    #[test]
    fn importing_the_same_content_twice_keeps_one_track() {
        let (dir, connection) = setup();
        let a = dir.path().join("a.wav");
        let copy = dir.path().join("copy.wav");
        std::fs::write(&a, silent_wav(1, 128)).unwrap();
        std::fs::write(&copy, silent_wav(1, 128)).unwrap();

        let first = import_file(&connection, &a).unwrap();
        let second = import_file(&connection, &copy).unwrap();
        assert_eq!(first.id, second.id, "同じ内容は同じ曲");
        assert_eq!(list_tracks(&connection, "").unwrap().len(), 1);
    }

    #[test]
    fn different_content_is_a_different_track() {
        let (dir, connection) = setup();
        let a = dir.path().join("a.wav");
        let b = dir.path().join("b.wav");
        std::fs::write(&a, silent_wav(1, 128)).unwrap();
        std::fs::write(&b, silent_wav(1, 7)).unwrap();
        import_file(&connection, &a).unwrap();
        import_file(&connection, &b).unwrap();
        assert_eq!(list_tracks(&connection, "").unwrap().len(), 2);
    }

    #[test]
    fn content_hash_matches_the_known_sha256() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("abc.bin");
        std::fs::write(&path, b"abc").unwrap();
        assert_eq!(
            content_hash(&path).unwrap(),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn a_non_audio_file_is_rejected_without_a_row() {
        let (dir, connection) = setup();
        let path = dir.path().join("memo.txt");
        std::fs::write(&path, b"not audio at all").unwrap();
        assert!(import_file(&connection, &path).is_err());
        assert!(list_tracks(&connection, "").unwrap().is_empty());
    }

    #[test]
    fn search_matches_path_and_is_case_insensitive() {
        let (dir, connection) = setup();
        let path = dir.path().join("Summer.wav");
        std::fs::write(&path, silent_wav(1, 3)).unwrap();
        import_file(&connection, &path).unwrap();
        assert_eq!(list_tracks(&connection, "SUMMER").unwrap().len(), 1);
        assert!(list_tracks(&connection, "winter").unwrap().is_empty());
    }

    #[test]
    fn playlists_keep_order_and_reject_unknown_tracks() {
        let (dir, connection) = setup();
        let a = dir.path().join("a.wav");
        let b = dir.path().join("b.wav");
        std::fs::write(&a, silent_wav(1, 1)).unwrap();
        std::fs::write(&b, silent_wav(1, 2)).unwrap();
        let ta = import_file(&connection, &a).unwrap();
        let tb = import_file(&connection, &b).unwrap();

        let playlist = create_playlist(&connection, " 朝 ").unwrap();
        assert_eq!(playlist.name, "朝");
        set_playlist_tracks(&connection, &playlist.id, &[tb.id.clone(), ta.id.clone()]).unwrap();
        let listed = list_playlists(&connection).unwrap();
        assert_eq!(listed[0].track_ids, vec![tb.id.clone(), ta.id.clone()]);

        let unknown = set_playlist_tracks(&connection, &playlist.id, &["nope".to_string()]);
        assert!(unknown.is_err());
        // 失敗しても、前の並びは残る（保存は一括）
        assert_eq!(list_playlists(&connection).unwrap()[0].track_ids, vec![tb.id, ta.id]);
    }

    #[test]
    fn empty_playlist_names_are_rejected() {
        let (_dir, connection) = setup();
        assert!(create_playlist(&connection, "   ").is_err());
        assert!(create_playlist(&connection, &"a".repeat(201)).is_err());
    }
}
