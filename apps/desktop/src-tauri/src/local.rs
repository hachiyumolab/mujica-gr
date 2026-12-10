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
// remote_id は、サーバー側の同じプレイリストの ID（一度つながったら変わらない）。
// updated_at は最後に変わった日時（同期で新しいほうを採用するための印）。
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct LocalPlaylist {
    pub id: String,
    pub name: String,
    pub track_ids: Vec<String>,
    pub remote_id: Option<String>,
    pub updated_at: String,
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
// 初めて起動した端末では、入れ物のフォルダ（アプリのデータフォルダ）もまだ無いので、先に作る。
pub fn open(db: &Path) -> Result<Connection, String> {
    if let Some(dir) = db.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("ライブラリの保存先を作れません: {e}"))?;
    }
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
    // 古い版の DB には、後から増えた列がない。足りなければ足す（同じ DB を何度開いても同じ結果）
    ensure_column(&connection, "playlists", "remote_id", "TEXT")?;
    ensure_column(&connection, "playlists", "updated_at", "TEXT NOT NULL DEFAULT ''")?;
    connection
        .execute_batch(
            "CREATE UNIQUE INDEX IF NOT EXISTS playlists_remote ON playlists(remote_id);
             CREATE TABLE IF NOT EXISTS playlist_backups (
                 id INTEGER PRIMARY KEY AUTOINCREMENT,
                 playlist_id TEXT NOT NULL,
                 saved_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                 name TEXT NOT NULL,
                 track_ids TEXT NOT NULL
             );",
        )
        .map_err(|e| format!("ライブラリを準備できません: {e}"))?;
    Ok(connection)
}

// 表に列が無ければ足す。
fn ensure_column(connection: &Connection, table: &str, column: &str, declaration: &str) -> Result<(), String> {
    let mut statement = connection
        .prepare(&format!("PRAGMA table_info({table})"))
        .map_err(|e| format!("ライブラリを準備できません: {e}"))?;
    let names = statement
        .query_map([], |row| row.get::<_, String>(1))
        .map_err(|e| format!("ライブラリを準備できません: {e}"))?
        .collect::<Result<Vec<String>, _>>()
        .map_err(|e| format!("ライブラリを準備できません: {e}"))?;
    if !names.iter().any(|name| name == column) {
        connection
            .execute_batch(&format!("ALTER TABLE {table} ADD COLUMN {column} {declaration};"))
            .map_err(|e| format!("ライブラリを移行できません: {e}"))?;
    }
    Ok(())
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

// アプリ専用のフォルダにコピーする音声の形式（サーバーが受け付けるものと同じ）
const AUDIO_EXTENSIONS: [&str; 8] = ["flac", "mp3", "m4a", "aac", "ogg", "opus", "wav", "alac"];
// 1 曲の大きさの上限（サーバーのアップロードの上限と同じ）
pub const MAX_TRACK_BYTES: usize = 512 * 1024 * 1024;

// 追加できるファイル名か。1 つの名前だけで、隠しファイルではなく、音声の拡張子を持つもの
fn checked_file_name(name: &str) -> Result<&str, String> {
    let single = !name.contains(['/', '\\', '\0']) && !name.starts_with('.');
    let audio = Path::new(name)
        .extension()
        .is_some_and(|e| AUDIO_EXTENSIONS.iter().any(|known| e.eq_ignore_ascii_case(known)));
    if single && audio {
        Ok(name)
    } else {
        Err("対応していないファイルです".to_string())
    }
}

// 音声をアプリ専用のフォルダ（music_dir）にコピーして、端末のライブラリに追加する。元のファイルには触れない。
// 同じ内容の曲がもうあれば増やさない。ただし、その曲のファイルが無くなっていれば、今回のコピーに差し替える。
pub fn add_copy(connection: &Connection, music_dir: &Path, name: &str, data: &[u8]) -> Result<LocalTrack, String> {
    let name = checked_file_name(name)?;
    if data.len() > MAX_TRACK_BYTES {
        return Err("ファイルが大きすぎます（512 MB まで）".to_string());
    }
    let hash: String = Sha256::digest(data).iter().map(|b| format!("{b:02x}")).collect();
    let existing = find_by_hash(connection, &hash)?;
    if let Some(track) = &existing {
        if Path::new(&track.path).is_file() {
            return Ok(track.clone());
        }
    }
    // 内容ごとのフォルダに、元の名前で置く（アップロードするときに、元のファイル名で送れる）
    let folder = music_dir.join(&hash[..16]);
    std::fs::create_dir_all(&folder).map_err(|e| format!("保存先を作れません: {e}"))?;
    let target = folder.join(name);
    let partial = folder.join(".partial");
    let written = std::fs::write(&partial, data).and_then(|_| std::fs::rename(&partial, &target));
    if let Err(e) = written {
        let _ = std::fs::remove_file(&partial);
        let _ = std::fs::remove_dir(&folder); // 空のときだけ消える
        return Err(format!("音声を保存できません: {e}"));
    }
    let added = match existing {
        Some(track) => connection
            .execute("UPDATE tracks SET path = ?2 WHERE id = ?1", params![track.id, target.to_string_lossy()])
            .map_err(|e| format!("曲を登録できません: {e}"))
            .and_then(|_| find_by_hash(connection, &hash)?.ok_or_else(|| "登録した曲が見つかりません".to_string())),
        None => import_file(connection, &target),
    };
    if added.is_err() {
        let _ = std::fs::remove_file(&target);
        let _ = std::fs::remove_dir(&folder);
    }
    added
}

// 曲を端末のライブラリから削除する。端末のプレイリストからも外れる。
// ファイルを消すのは、アプリ専用のフォルダ（managed）の中にあるコピーだけ。利用者の元のファイルは消さない。
pub fn remove_track(connection: &Connection, managed: &[std::path::PathBuf], id: &str) -> Result<(), String> {
    let path: Option<String> = connection
        .query_row("SELECT path FROM tracks WHERE id = ?1", [id], |row| row.get(0))
        .optional()
        .map_err(|e| format!("曲を探せません: {e}"))?;
    let Some(path) = path else {
        return Ok(()); // もう無い
    };
    // リンクや `..` をたどった本当の場所で判定する
    if let Ok(real) = std::fs::canonicalize(&path) {
        let root = managed
            .iter()
            .filter_map(|dir| std::fs::canonicalize(dir).ok())
            .find(|dir| real.starts_with(dir));
        if let Some(root) = root {
            std::fs::remove_file(&real).map_err(|e| format!("曲のファイルを削除できません: {e}"))?;
            if let Some(parent) = real.parent().filter(|parent| *parent != root) {
                let _ = std::fs::remove_dir(parent); // 空のときだけ消える
            }
        }
    }
    connection
        .execute("DELETE FROM tracks WHERE id = ?1", [id])
        .map_err(|e| format!("曲を削除できません: {e}"))?;
    Ok(())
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

fn checked_playlist_name(name: &str) -> Result<&str, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() || trimmed.chars().count() > 200 {
        return Err("名前は 1〜200 文字で指定してください".to_string());
    }
    Ok(trimmed)
}

// 名前と曲を一緒に保存する。曲の保存に失敗したら空のリストも残さない。
pub fn create_playlist(
    connection: &Connection,
    name: &str,
    track_ids: &[String],
) -> Result<LocalPlaylist, String> {
    let trimmed = checked_playlist_name(name)?;
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let id = format!("pl-{nanos:x}");
    let transaction = connection
        .unchecked_transaction()
        .map_err(|e| format!("保存を始められません: {e}"))?;
    transaction
        .execute(
            "INSERT INTO playlists (id, name, updated_at) VALUES (?1, ?2, CURRENT_TIMESTAMP)",
            params![id, trimmed],
        )
        .map_err(|e| format!("プレイリストを作れません: {e}"))?;
    insert_playlist_tracks(&transaction, &id, track_ids)?;
    let updated_at: String = transaction
        .query_row("SELECT updated_at FROM playlists WHERE id = ?1", [&id], |row| row.get(0))
        .map_err(|e| format!("プレイリストを読めません: {e}"))?;
    transaction
        .commit()
        .map_err(|e| format!("プレイリストを保存できません: {e}"))?;
    Ok(LocalPlaylist {
        id,
        name: trimmed.to_string(),
        track_ids: track_ids.to_vec(),
        remote_id: None,
        updated_at,
    })
}

// 端末のプレイリストだけを変更する（音声ファイルには触れない）。
pub fn rename_playlist(connection: &Connection, id: &str, name: &str) -> Result<(), String> {
    let name = checked_playlist_name(name)?;
    let changed = connection.execute(
        "UPDATE playlists SET name = ?2, updated_at = CURRENT_TIMESTAMP WHERE id = ?1",
        params![id, name],
    ).map_err(|e| format!("名前を変えられません: {e}"))?;
    if changed == 0 {
        return Err("プレイリストが見つかりません".to_string());
    }
    Ok(())
}

pub fn delete_playlist(connection: &Connection, id: &str) -> Result<(), String> {
    let transaction = connection.unchecked_transaction()
        .map_err(|e| format!("削除を始められません: {e}"))?;
    let changed = transaction.execute("DELETE FROM playlists WHERE id = ?1", [id])
        .map_err(|e| format!("プレイリストを削除できません: {e}"))?;
    if changed == 0 {
        return Err("プレイリストが見つかりません".to_string());
    }
    transaction.execute("DELETE FROM playlist_backups WHERE playlist_id = ?1", [id])
        .map_err(|e| format!("保存した版を削除できません: {e}"))?;
    transaction.commit().map_err(|e| format!("削除を確定できません: {e}"))
}

// プレイリストの曲を、指定の並びに置き換える。存在しない曲 ID は拒否する。
pub fn set_playlist_tracks(connection: &Connection, id: &str, track_ids: &[String]) -> Result<(), String> {
    let transaction = connection
        .unchecked_transaction()
        .map_err(|e| format!("保存を始められません: {e}"))?;
    transaction
        .execute("DELETE FROM playlist_entries WHERE playlist_id = ?1", [id])
        .map_err(|e| format!("プレイリストを更新できません: {e}"))?;
    insert_playlist_tracks(&transaction, id, track_ids)?;
    transaction
        .execute(
            "UPDATE playlists SET updated_at = CURRENT_TIMESTAMP WHERE id = ?1",
            [id],
        )
        .map_err(|e| format!("プレイリストを更新できません: {e}"))?;
    transaction
        .commit()
        .map_err(|e| format!("プレイリストを保存できません: {e}"))
}

fn insert_playlist_tracks(
    connection: &Connection,
    id: &str,
    track_ids: &[String],
) -> Result<(), String> {
    for (position, track_id) in track_ids.iter().enumerate() {
        connection
            .execute(
                "INSERT INTO playlist_entries (playlist_id, position, track_id) VALUES (?1, ?2, ?3)",
                params![id, position as i64, track_id],
            )
            .map_err(|e| format!("曲を入れられません（端末にない曲かもしれません）: {e}"))?;
    }
    Ok(())
}

// サーバーの同じプレイリストに合わせて、名前・曲・日時を書き換える（同期）。
// 今の版と内容が違えば、書き換える前の版を playlist_backups に残す（直近 10 件）。
// remote_id は、そのプレイリストがサーバーのどれと同じかを覚える（一度つないだら変えない）。
pub fn set_playlist_from_sync(
    connection: &Connection,
    id: &str,
    remote_id: &str,
    name: &str,
    track_ids: &[String],
    updated_at: &str,
) -> Result<(), String> {
    let current = list_playlists(connection)?
        .into_iter()
        .find(|p| p.id == id)
        .ok_or_else(|| "同期先のプレイリストが見つかりません".to_string())?;
    let transaction = connection
        .unchecked_transaction()
        .map_err(|e| format!("保存を始められません: {e}"))?;
    if current.name != name || current.track_ids != track_ids {
        let saved = serde_json::to_string(&current.track_ids).map_err(|e| format!("版を残せません: {e}"))?;
        transaction
            .execute(
                "INSERT INTO playlist_backups (playlist_id, name, track_ids) VALUES (?1, ?2, ?3)",
                params![id, current.name, saved],
            )
            .map_err(|e| format!("版を残せません: {e}"))?;
        transaction
            .execute(
                "DELETE FROM playlist_backups WHERE playlist_id = ?1 AND id NOT IN \
                 (SELECT id FROM playlist_backups WHERE playlist_id = ?1 ORDER BY id DESC LIMIT 10)",
                [id],
            )
            .map_err(|e| format!("版を整理できません: {e}"))?;
    }
    transaction
        .execute(
            "UPDATE playlists SET name = ?2, remote_id = ?3, updated_at = ?4 WHERE id = ?1",
            params![id, name, remote_id, updated_at],
        )
        .map_err(|e| format!("プレイリストを同期できません（同じサーバーの版が別にあるかもしれません）: {e}"))?;
    transaction
        .execute("DELETE FROM playlist_entries WHERE playlist_id = ?1", [id])
        .map_err(|e| format!("プレイリストを同期できません: {e}"))?;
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
        .prepare("SELECT id, name, remote_id, updated_at FROM playlists ORDER BY created_at, id")
        .map_err(|e| format!("プレイリストを準備できません: {e}"))?;
    let heads = statement
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, String>(3)?,
            ))
        })
        .map_err(|e| format!("プレイリストを取得できません: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("プレイリストを読めません: {e}"))?;
    let mut entries = connection
        .prepare("SELECT track_id FROM playlist_entries WHERE playlist_id = ?1 ORDER BY position")
        .map_err(|e| format!("プレイリストを準備できません: {e}"))?;
    let mut playlists = Vec::with_capacity(heads.len());
    for (id, name, remote_id, updated_at) in heads {
        let track_ids = entries
            .query_map([&id], |row| row.get::<_, String>(0))
            .map_err(|e| format!("プレイリストの曲を取得できません: {e}"))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("プレイリストの曲を読めません: {e}"))?;
        playlists.push(LocalPlaylist {
            id,
            name,
            track_ids,
            remote_id,
            updated_at,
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
    fn opening_in_a_folder_that_does_not_exist_yet_creates_the_folder() {
        // 初めて起動した端末では、アプリのデータフォルダがまだ無い
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("com.example.app").join("library.sqlite");
        let connection = open(&db).unwrap();
        connection.execute_batch("SELECT 1;").unwrap();
        assert!(db.exists());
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

        let playlist = create_playlist(&connection, " 朝 ", &[]).unwrap();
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
    fn create_with_tracks_does_not_leave_an_empty_playlist_on_failure() {
        let (dir, connection) = setup();
        let path = dir.path().join("a.wav");
        std::fs::write(&path, silent_wav(1, 1)).unwrap();
        let track = import_file(&connection, &path).unwrap();

        assert!(create_playlist(&connection, "朝", &[track.id.clone(), "nope".into()]).is_err());
        assert!(list_playlists(&connection).unwrap().is_empty());

        let created = create_playlist(&connection, "朝", &[track.id]).unwrap();
        assert_eq!(list_playlists(&connection).unwrap(), vec![created]);
    }

    #[test]
    fn sync_keeps_the_identity_and_backs_up_only_real_changes() {
        let (dir, connection) = setup();
        let path = dir.path().join("a.wav");
        std::fs::write(&path, silent_wav(1, 1)).unwrap();
        let track = import_file(&connection, &path).unwrap();
        let playlist = create_playlist(&connection, "朝", &[]).unwrap();
        set_playlist_tracks(&connection, &playlist.id, &[track.id.clone()]).unwrap();

        // 初めて同期：サーバーの ID（remote-1）とつなぐ。前の版（内容つき）を残す
        set_playlist_from_sync(&connection, &playlist.id, "remote-1", "朝", &[track.id.clone()], "2026-01-01 00:00:00").unwrap();
        // 内容が同じなら、同期しても版は残らない（変わったときだけ残す）
        set_playlist_from_sync(&connection, &playlist.id, "remote-1", "朝", &[track.id.clone()], "2026-01-01 00:00:00").unwrap();
        let count_backups = |connection: &Connection| -> i64 {
            connection
                .query_row("SELECT COUNT(*) FROM playlist_backups", [], |row| row.get(0))
                .unwrap()
        };
        assert_eq!(count_backups(&connection), 0, "内容が同じなら版を増やさない");

        // 名前が変わったら、同じプレイリストのまま（ID も増えない）。変わる前の版は一つ残る
        set_playlist_from_sync(&connection, &playlist.id, "remote-1", "夜", &[track.id.clone()], "2026-01-02 00:00:00").unwrap();
        assert_eq!(count_backups(&connection), 1, "変わったときは前の版を残す");
        let listed = list_playlists(&connection).unwrap();
        assert_eq!(listed.len(), 1, "名前が変わっても重複しない");
        assert_eq!(listed[0].name, "夜");
        assert_eq!(listed[0].remote_id.as_deref(), Some("remote-1"));
        assert_eq!(listed[0].updated_at, "2026-01-02 00:00:00");

        // 同じサーバーの版を、別の端末のプレイリストに二重につなぐことはできない
        let other = create_playlist(&connection, "別", &[]).unwrap();
        let clash = set_playlist_from_sync(&connection, &other.id, "remote-1", "別", &[], "2026-01-03 00:00:00");
        assert!(clash.is_err());
    }

    #[test]
    fn opening_an_old_database_adds_the_new_columns_once() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("old.sqlite");
        {
            let connection = Connection::open(&path).unwrap();
            connection
                .execute_batch("CREATE TABLE playlists (id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);")
                .unwrap();
        }
        open(&path).unwrap();
        // 二度開いても、列が重複して足されることはない
        let connection = open(&path).unwrap();
        assert!(list_playlists(&connection).unwrap().is_empty());
    }

    #[test]
    fn empty_playlist_names_are_rejected() {
        let (_dir, connection) = setup();
        assert!(create_playlist(&connection, "   ", &[]).is_err());
        assert!(create_playlist(&connection, &"a".repeat(201), &[]).is_err());
    }

    #[test]
    fn add_copy_keeps_the_original_and_stores_one_copy_per_content() {
        let (dir, connection) = setup();
        let original = dir.path().join("元.wav");
        std::fs::write(&original, silent_wav(1, 1)).unwrap();
        let music = dir.path().join("music");
        let first = add_copy(&connection, &music, "元.wav", &std::fs::read(&original).unwrap()).unwrap();
        let again = add_copy(&connection, &music, "別名.wav", &silent_wav(1, 1)).unwrap();
        assert_eq!(first, again);
        assert!(Path::new(&first.path).starts_with(&music));
        assert!(first.path.ends_with("元.wav"));
        assert!(original.exists());
        assert_eq!(list_tracks(&connection, "").unwrap().len(), 1);

        // コピーが無くなっていたら、同じ曲を足し直すと戻る
        std::fs::remove_file(&first.path).unwrap();
        let restored = add_copy(&connection, &music, "元.wav", &silent_wav(1, 1)).unwrap();
        assert!(Path::new(&restored.path).is_file());
    }

    #[test]
    fn add_copy_refuses_other_files_and_leaves_nothing() {
        let (dir, connection) = setup();
        let music = dir.path().join("music");
        for name in ["memo.txt", ".hidden.wav", "../a.wav", "a/b.wav", "noext"] {
            assert!(add_copy(&connection, &music, name, &silent_wav(1, 1)).is_err(), "{name}");
        }
        assert!(add_copy(&connection, &music, "broken.wav", b"not audio").is_err());
        let left = std::fs::read_dir(&music).map(|entries| entries.count()).unwrap_or(0);
        assert_eq!(left, 0);
    }

    #[test]
    fn remove_track_deletes_only_copies_inside_the_app_folder() {
        let (dir, connection) = setup();
        let music = dir.path().join("music");
        let copied = add_copy(&connection, &music, "a.wav", &silent_wav(1, 1)).unwrap();
        // 前のバージョンで、利用者のファイルを参照したまま取り込んだ曲
        let outside = dir.path().join("利用者の曲.wav");
        std::fs::write(&outside, silent_wav(1, 2)).unwrap();
        let referenced = import_file(&connection, &outside).unwrap();
        let list = create_playlist(&connection, "夏", &[copied.id.clone(), referenced.id.clone()]).unwrap();

        let managed = vec![music.clone()];
        remove_track(&connection, &managed, &copied.id).unwrap();
        remove_track(&connection, &managed, &referenced.id).unwrap();
        remove_track(&connection, &managed, "無い曲").unwrap();

        assert!(!Path::new(&copied.path).exists());
        assert!(music.exists(), "置き場所そのものは残す");
        assert!(outside.exists(), "利用者のファイルは消さない");
        assert!(list_tracks(&connection, "").unwrap().is_empty());
        let after = list_playlists(&connection).unwrap().into_iter().find(|p| p.id == list.id).unwrap();
        assert!(after.track_ids.is_empty());
    }
}
