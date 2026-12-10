use std::path::Path;

use rusqlite::{params, Connection, OptionalExtension};

use crate::error::ApiError;
use crate::metadata::AudioMetadata;
use crate::models::{SyncManifest, SyncPlaylist, SyncTrack, Track};

pub(crate) fn open(path: &Path) -> Result<Connection, ApiError> {
    let connection = Connection::open(path)
        .map_err(|e| ApiError::internal(format!("カタログ DB を開けません: {e}")))?;
    connection
        .busy_timeout(std::time::Duration::from_secs(5))
        .and_then(|_| connection.execute_batch("PRAGMA foreign_keys = ON;"))
        .map_err(|e| ApiError::internal(format!("カタログ DB を設定できません: {e}")))?;
    Ok(connection)
}

pub fn initialize(path: &Path) -> Result<(), ApiError> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| ApiError::internal(format!("DB 保存先を作成できません: {e}")))?;
    }
    let connection = open(path)?;
    connection
        .execute_batch("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;")
        .map_err(|e| ApiError::internal(format!("カタログ DB を設定できません: {e}")))?;
    let version: i64 = connection
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .map_err(|e| ApiError::internal(format!("カタログ DB の版を取得できません: {e}")))?;
    match version {
        0 => connection.execute_batch(
            "BEGIN;
             CREATE TABLE IF NOT EXISTS tracks (
                 id TEXT PRIMARY KEY NOT NULL,
                 source_path TEXT NOT NULL UNIQUE,
                 title TEXT,
                 artist TEXT,
                 album_artist TEXT,
                 album TEXT,
                 genre TEXT,
                 year INTEGER,
                 track_number INTEGER,
                 disc_number INTEGER,
                 duration_ms INTEGER NOT NULL,
                 format TEXT NOT NULL,
                 bitrate_kbps INTEGER,
                 sample_rate_hz INTEGER,
                 channels INTEGER,
                 file_size INTEGER NOT NULL,
                 added_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
             );
             CREATE INDEX IF NOT EXISTS tracks_sort_order ON tracks(artist, album, disc_number, track_number, title);
             PRAGMA user_version = 1;
             COMMIT;",
        ).map_err(|e| ApiError::internal(format!("カタログ DB を初期化できません: {e}")))?,
        1..=18 => {}
        _ => return Err(ApiError::internal(format!("未対応のカタログ DB バージョンです: {version}"))),
    }
    if version < 2 {
        connection
            .execute_batch(
                "BEGIN;
             ALTER TABLE tracks ADD COLUMN source_missing INTEGER NOT NULL DEFAULT 0;
             ALTER TABLE tracks ADD COLUMN cover_mime TEXT;
             ALTER TABLE tracks ADD COLUMN cover_data BLOB;
             PRAGMA user_version = 2;
             COMMIT;",
            )
            .map_err(|e| ApiError::internal(format!("カタログ DB を移行できません: {e}")))?;
    }
    if version < 3 {
        connection
            .execute_batch(
                "BEGIN;
             CREATE TABLE playlists (
                 id TEXT PRIMARY KEY NOT NULL,
                 name TEXT NOT NULL,
                 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
             );
             CREATE TABLE playlist_entries (
                 playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
                 position INTEGER NOT NULL,
                 track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
                 PRIMARY KEY (playlist_id, position)
             );
             CREATE INDEX playlist_entries_track ON playlist_entries(track_id);
             PRAGMA user_version = 3;
             COMMIT;",
            )
            .map_err(|e| ApiError::internal(format!("プレイリスト DB を移行できません: {e}")))?;
    }
    if version < 4 {
        connection
            .execute_batch(
                "BEGIN;
             CREATE TABLE playback_history (
                 id INTEGER PRIMARY KEY AUTOINCREMENT,
                 track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
                 played_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
             );
             CREATE INDEX playback_history_recent ON playback_history(id DESC);
             CREATE INDEX playback_history_track ON playback_history(track_id);
             PRAGMA user_version = 4;
             COMMIT;",
            )
            .map_err(|e| ApiError::internal(format!("再生履歴 DB を移行できません: {e}")))?;
    }
    if version < 5 {
        connection.execute_batch(
            "BEGIN;
             CREATE TABLE import_jobs (
                 id TEXT PRIMARY KEY,
                 source_path TEXT NOT NULL,
                 status TEXT NOT NULL,
                 total INTEGER NOT NULL DEFAULT 0,
                 processed INTEGER NOT NULL DEFAULT 0,
                 imported INTEGER NOT NULL DEFAULT 0,
                 failed INTEGER NOT NULL DEFAULT 0,
                 skipped_links INTEGER NOT NULL DEFAULT 0,
                 error TEXT,
                 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
             );
             CREATE UNIQUE INDEX import_jobs_one_active ON import_jobs((1)) WHERE status IN ('queued', 'running');
             CREATE TABLE import_job_failures (
                 job_id TEXT NOT NULL REFERENCES import_jobs(id) ON DELETE CASCADE,
                 source_path TEXT NOT NULL,
                 code TEXT NOT NULL,
                 message TEXT NOT NULL
             );
             CREATE INDEX import_job_failures_job ON import_job_failures(job_id);
             PRAGMA user_version = 5;
             COMMIT;",
        ).map_err(|e| ApiError::internal(format!("取り込みジョブ DB を移行できません: {e}")))?;
    }
    if version < 6 {
        connection.execute_batch(
            "BEGIN;
             DROP INDEX import_jobs_one_active;
             CREATE UNIQUE INDEX import_jobs_one_active ON import_jobs((1)) WHERE status IN ('queued', 'running', 'cancelling');
             ALTER TABLE import_jobs ADD COLUMN snapshot_ready INTEGER NOT NULL DEFAULT 0;
             CREATE TABLE import_job_items (
                 job_id TEXT NOT NULL REFERENCES import_jobs(id) ON DELETE CASCADE,
                 position INTEGER NOT NULL,
                 source_path TEXT NOT NULL,
                 status TEXT NOT NULL DEFAULT 'pending',
                 PRIMARY KEY(job_id, position)
             );
             PRAGMA user_version = 6;
             COMMIT;",
        ).map_err(|e| ApiError::internal(format!("取り込みジョブ DB を移行できません: {e}")))?;
    }
    if version < 7 {
        connection.execute_batch(
            "BEGIN;
             UPDATE import_job_items SET status = 'failed'
             WHERE status = 'processed' AND EXISTS (
                 SELECT 1 FROM import_job_failures f
                 WHERE f.job_id = import_job_items.job_id AND f.source_path = import_job_items.source_path
             );
             PRAGMA user_version = 7;
             COMMIT;",
        ).map_err(|e| ApiError::internal(format!("取り込みジョブ DB を移行できません: {e}")))?;
    }
    if version < 8 {
        connection.execute_batch(
            "BEGIN;
             ALTER TABLE tracks ADD COLUMN content_hash TEXT;
             CREATE INDEX IF NOT EXISTS tracks_content_hash ON tracks(content_hash);
             PRAGMA user_version = 8;
             COMMIT;",
        ).map_err(|e| ApiError::internal(format!("曲の DB を移行できません: {e}")))?;
    }
    if version < 9 {
        // プレイリストの古い版（名前と曲順）を残す表。上書きする前の版をここへ入れる
        connection.execute_batch(
            "BEGIN;
             CREATE TABLE IF NOT EXISTS playlist_versions (
                 id INTEGER PRIMARY KEY AUTOINCREMENT,
                 playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
                 name TEXT NOT NULL,
                 track_ids TEXT NOT NULL,
                 saved_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
             );
             CREATE INDEX IF NOT EXISTS playlist_versions_playlist ON playlist_versions(playlist_id, id);
             PRAGMA user_version = 9;
             COMMIT;",
        ).map_err(|e| ApiError::internal(format!("プレイリストの DB を移行できません: {e}")))?;
    }
    if version < 10 {
        // プレイリストの並び順の列を足す。今までの並び（作った順）を、そのまま 0, 1, 2… の番号にして引き継ぐ
        connection.execute_batch(
            "BEGIN;
             ALTER TABLE playlists ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;
             UPDATE playlists SET sort_order = (
                 SELECT COUNT(*) FROM playlists other
                 WHERE (other.created_at, other.id) < (playlists.created_at, playlists.id)
             );
             PRAGMA user_version = 10;
             COMMIT;",
        ).map_err(|e| ApiError::internal(format!("プレイリストの DB を移行できません: {e}")))?;
    }
    if version < 11 {
        // ジャケットの指紋の列を足し、保存済みのジャケット画像から計算して埋める（取り込み直しは要らない）。
        // 列を足して値を入れるだけで、今あるデータは消さない
        add_cover_hashes(&connection)
            .map_err(|e| ApiError::internal(format!("ジャケットの指紋を DB に足せません: {e}")))?;
    }
    if version < 12 {
        // 作曲者の列を足す。列を足すだけで、今あるデータは消さない（値は取り込み直したときに入る）
        add_composer(&connection)
            .map_err(|e| ApiError::internal(format!("作曲者の列を DB に足せません: {e}")))?;
    }
    if version < 13 {
        // 端末の間の同期（お気に入り・スター付き・再生の記録）の表を足す。表を足すだけで、今あるデータは変えない
        connection
            .execute_batch(
                "BEGIN;
             CREATE TABLE IF NOT EXISTS listening_sync (
                 kind TEXT NOT NULL,
                 key TEXT NOT NULL,
                 value TEXT,
                 updated_at INTEGER NOT NULL,
                 seq INTEGER NOT NULL,
                 PRIMARY KEY (kind, key)
             );
             CREATE INDEX IF NOT EXISTS listening_sync_seq ON listening_sync(seq);
             PRAGMA user_version = 13;
             COMMIT;",
            )
            .map_err(|e| ApiError::internal(format!("同期の表を DB に足せません: {e}")))?;
    }
    if version < 14 {
        // タグの読み直し用の列を足す。列を足すだけで、今あるデータは消さない
        add_rescan_columns(&connection)
            .map_err(|e| ApiError::internal(format!("タグの読み直し用に DB を移行できません: {e}")))?;
    }
    if version < 15 {
        // 曲の解析結果（光の演出と曲のつなぎに使う）の置き場所の表を足す。表を足すだけで、今あるデータは変えない
        connection
            .execute_batch(
                "BEGIN;
             CREATE TABLE IF NOT EXISTS track_analysis (
                 track_id TEXT PRIMARY KEY,
                 stamp TEXT NOT NULL,
                 version INTEGER NOT NULL,
                 data BLOB NOT NULL,
                 updated_at INTEGER NOT NULL
             );
             PRAGMA user_version = 15;
             COMMIT;",
            )
            .map_err(|e| ApiError::internal(format!("解析結果の表を DB に足せません: {e}")))?;
    }
    if version < 16 {
        // 音楽フォルダのファイルの更新日時（ミリ秒）の列を足す。ファイルの変更を見張るために使う。
        // 列を足すだけで、今あるデータは変えない（値は、見張りの最初の回に、今のファイルから入る）
        add_source_modified(&connection)
            .map_err(|e| ApiError::internal(format!("ファイルの更新日時の列を DB に足せません: {e}")))?;
    }
    if version < 17 {
        // ゲームの記録の表を足す。表を足すだけで、今あるデータは変えない
        connection
            .execute_batch(
                "BEGIN;
             CREATE TABLE IF NOT EXISTS game_records (
                 board TEXT NOT NULL,
                 at INTEGER NOT NULL,
                 correct INTEGER NOT NULL,
                 answered INTEGER NOT NULL,
                 planned INTEGER NOT NULL,
                 total_sec REAL NOT NULL,
                 cleared INTEGER NOT NULL,
                 speed REAL,
                 PRIMARY KEY (board, at)
             );
             PRAGMA user_version = 17;
             COMMIT;",
            )
            .map_err(|e| ApiError::internal(format!("ゲームの記録の表を DB に足せません: {e}")))?;
    }
    if version < 18 {
        // ジャケット画像を、曲ごとではなく画像ごとに 1 つだけ持つ（同じアルバムの曲で、同じ画像が重ならないように）
        share_covers(&connection)
            .map_err(|e| ApiError::internal(format!("ジャケット画像の保存の形を DB で直せません: {e}")))?;
        // 空いた場所を返して、ファイルを小さくする。できなくても、空きは次の登録で使われるので、起動は続ける
        if let Err(e) = connection.execute_batch("VACUUM;") {
            eprintln!("カタログ DB を小さくできませんでした: {e}");
        }
    }
    connection.execute(
        "UPDATE import_jobs SET status = CASE WHEN status = 'cancelling' THEN 'cancelled' ELSE 'interrupted' END, error = 'サーバーの再起動により中断されました', updated_at = CURRENT_TIMESTAMP WHERE status IN ('queued', 'running', 'cancelling')",
        [],
    ).map_err(|e| ApiError::internal(format!("取り込みジョブを復旧できません: {e}")))?;
    Ok(())
}

// 画像は covers に指紋ごとに 1 つ置き、曲は指紋（cover_hash）で指す。使う曲が無くなった画像は、自動で消す
fn share_covers(connection: &Connection) -> rusqlite::Result<()> {
    let transaction = connection.unchecked_transaction()?;
    transaction.execute_batch("CREATE TABLE IF NOT EXISTS covers (hash TEXT PRIMARY KEY NOT NULL, data BLOB NOT NULL);")?;
    // 列が無ければ移し終わっている（版の番号だけ古い DB でも、移行をやり直せるように）
    let exists: bool = transaction.query_row(
        "SELECT EXISTS (SELECT 1 FROM pragma_table_info('tracks') WHERE name = 'cover_data')",
        [],
        |row| row.get(0),
    )?;
    if exists {
        transaction.execute_batch(
            "INSERT OR IGNORE INTO covers(hash, data)
                 SELECT cover_hash, cover_data FROM tracks WHERE cover_data IS NOT NULL;
             ALTER TABLE tracks DROP COLUMN cover_data;",
        )?;
    }
    transaction.execute_batch(
        "CREATE INDEX IF NOT EXISTS tracks_cover_hash ON tracks(cover_hash);
         CREATE TRIGGER IF NOT EXISTS covers_drop_after_delete AFTER DELETE ON tracks
         WHEN OLD.cover_hash IS NOT NULL
         BEGIN
             DELETE FROM covers WHERE hash = OLD.cover_hash
                 AND NOT EXISTS (SELECT 1 FROM tracks WHERE cover_hash = OLD.cover_hash);
         END;
         CREATE TRIGGER IF NOT EXISTS covers_drop_after_change AFTER UPDATE OF cover_hash ON tracks
         WHEN OLD.cover_hash IS NOT NULL AND OLD.cover_hash IS NOT NEW.cover_hash
         BEGIN
             DELETE FROM covers WHERE hash = OLD.cover_hash
                 AND NOT EXISTS (SELECT 1 FROM tracks WHERE cover_hash = OLD.cover_hash);
         END;
         PRAGMA user_version = 18;",
    )?;
    transaction.commit()
}

fn add_composer(connection: &Connection) -> rusqlite::Result<()> {
    let transaction = connection.unchecked_transaction()?;
    // 列が既にあれば足さない（版の番号だけ古い DB でも、移行をやり直せるように）
    let exists: bool = transaction.query_row(
        "SELECT EXISTS (SELECT 1 FROM pragma_table_info('tracks') WHERE name = 'composer')",
        [],
        |row| row.get(0),
    )?;
    if !exists {
        transaction.execute_batch("ALTER TABLE tracks ADD COLUMN composer TEXT;")?;
    }
    transaction.execute_batch("PRAGMA user_version = 12;")?;
    transaction.commit()
}

fn add_source_modified(connection: &Connection) -> rusqlite::Result<()> {
    let transaction = connection.unchecked_transaction()?;
    // 列が既にあれば足さない（版の番号だけ古い DB でも、移行をやり直せるように）
    let exists: bool = transaction.query_row(
        "SELECT EXISTS (SELECT 1 FROM pragma_table_info('tracks') WHERE name = 'source_modified_ms')",
        [],
        |row| row.get(0),
    )?;
    if !exists {
        transaction.execute_batch("ALTER TABLE tracks ADD COLUMN source_modified_ms INTEGER;")?;
    }
    transaction.execute_batch("PRAGMA user_version = 16;")?;
    transaction.commit()
}

// 読み直しは、開始時の曲 ID とパスを控えて、停止後も同じ曲を対象にする
fn add_rescan_columns(connection: &Connection) -> rusqlite::Result<()> {
    let transaction = connection.unchecked_transaction()?;
    for (table, column, definition) in [
        ("import_jobs", "rescan", "INTEGER NOT NULL DEFAULT 0"),
        ("import_job_items", "track_id", "TEXT"),
    ] {
        let exists: bool = transaction.query_row(
            "SELECT EXISTS (SELECT 1 FROM pragma_table_info(?1) WHERE name = ?2)",
            [table, column],
            |row| row.get(0),
        )?;
        if !exists {
            transaction.execute_batch(&format!("ALTER TABLE {table} ADD COLUMN {column} {definition};"))?;
        }
    }
    transaction.execute_batch("PRAGMA user_version = 14;")?;
    transaction.commit()
}

// ジャケット画像の指紋：画像の SHA-256 の、先頭 16 文字（64 ビット。1 つのライブラリの中で見分けるには十分）
pub fn cover_hash(data: &[u8]) -> String {
    use sha2::Digest;
    let digest = sha2::Sha256::digest(data);
    digest.iter().take(8).map(|b| format!("{b:02x}")).collect()
}

fn add_cover_hashes(connection: &Connection) -> rusqlite::Result<()> {
    let transaction = connection.unchecked_transaction()?;
    // 列が既にあれば足さない（版の番号だけ古い DB でも、移行をやり直せるように）
    let exists: bool = transaction.query_row(
        "SELECT EXISTS (SELECT 1 FROM pragma_table_info('tracks') WHERE name = 'cover_hash')",
        [],
        |row| row.get(0),
    )?;
    if !exists {
        transaction.execute_batch("ALTER TABLE tracks ADD COLUMN cover_hash TEXT;")?;
    }
    {
        let mut select = transaction.prepare("SELECT id, cover_data FROM tracks WHERE cover_data IS NOT NULL AND cover_hash IS NULL")?;
        let mut update = transaction.prepare("UPDATE tracks SET cover_hash = ?2 WHERE id = ?1")?;
        let mut rows = select.query([])?;
        while let Some(row) = rows.next()? {
            let id: String = row.get(0)?;
            let data: Vec<u8> = row.get(1)?;
            update.execute(params![id, cover_hash(&data)])?;
        }
    }
    transaction.execute_batch("PRAGMA user_version = 11;")?;
    transaction.commit()
}

pub fn list(
    path: &Path,
    query: Option<&str>,
    limit: u32,
    offset: u64,
) -> Result<(Vec<Track>, u64), ApiError> {
    let connection = open(path)?;
    let total = connection
        .query_row(
            "SELECT COUNT(*) FROM tracks
             WHERE (?1 IS NULL
                OR instr(lower(COALESCE(title, '')), lower(?1)) > 0
                OR instr(lower(COALESCE(artist, '')), lower(?1)) > 0
                OR instr(lower(COALESCE(album_artist, '')), lower(?1)) > 0
                OR instr(lower(COALESCE(album, '')), lower(?1)) > 0
                OR instr(lower(source_path), lower(?1)) > 0)",
            [query],
            |row| row.get(0),
        )
        .map_err(|e| ApiError::internal(format!("曲数を取得できません: {e}")))?;
    let mut statement = connection
        .prepare(
            "SELECT id, source_path, title, artist, album_artist, album, genre, year,
                    track_number, disc_number, duration_ms, format, bitrate_kbps,
                    sample_rate_hz, channels, file_size, added_at, updated_at,
                    source_missing, cover_hash IS NOT NULL, content_hash, cover_hash, composer
             FROM tracks
             WHERE (?1 IS NULL
                OR instr(lower(COALESCE(title, '')), lower(?1)) > 0
                OR instr(lower(COALESCE(artist, '')), lower(?1)) > 0
                OR instr(lower(COALESCE(album_artist, '')), lower(?1)) > 0
                OR instr(lower(COALESCE(album, '')), lower(?1)) > 0
                OR instr(lower(source_path), lower(?1)) > 0)
             ORDER BY COALESCE(album_artist, artist, ''), COALESCE(album, ''),
                      disc_number, track_number, title, source_path
             LIMIT ?2 OFFSET ?3",
        )
        .map_err(|e| ApiError::internal(format!("曲一覧を準備できません: {e}")))?;
    let rows = statement
        .query_map(rusqlite::params![query, limit, offset], row_to_track)
        .map_err(|e| ApiError::internal(format!("曲一覧を取得できません: {e}")))?;
    let items = rows
        .map(|row| row.map_err(|e| ApiError::internal(format!("曲情報を読み込めません: {e}"))))
        .collect::<Result<Vec<_>, _>>()?;
    Ok((items, total))
}

pub fn get(path: &Path, id: &str) -> Result<Option<Track>, ApiError> {
    let connection = open(path)?;
    connection
        .query_row(
            "SELECT id, source_path, title, artist, album_artist, album, genre, year,
                    track_number, disc_number, duration_ms, format, bitrate_kbps,
                    sample_rate_hz, channels, file_size, added_at, updated_at,
                    source_missing, cover_hash IS NOT NULL, content_hash, cover_hash, composer
             FROM tracks WHERE id = ?1",
            [id],
            row_to_track,
        )
        .optional()
        .map_err(|e| ApiError::internal(format!("曲情報を取得できません: {e}")))
}

pub fn set_source_missing(
    path: &Path,
    id: &str,
    source_path: &str,
    missing: bool,
) -> Result<(), ApiError> {
    open(path)?
        .execute(
            "UPDATE tracks SET source_missing = ?3 WHERE id = ?1 AND source_path = ?2",
            params![id, source_path, missing],
        )
        .map_err(|e| ApiError::internal(format!("参照状態を保存できません: {e}")))?;
    Ok(())
}

pub fn cover(path: &Path, id: &str) -> Result<Option<(String, Vec<u8>)>, ApiError> {
    let connection = open(path)?;
    connection
        .query_row(
            "SELECT t.cover_mime, c.data FROM tracks t JOIN covers c ON c.hash = t.cover_hash WHERE t.id = ?1",
            [id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()
        .map_err(|e| ApiError::internal(format!("ジャケットを取得できません: {e}")))
}

// ジャケットの指紋だけを読む（大きな画像を読まずに、端末の控えが使えるかを答えるため）
pub fn cover_fingerprint(path: &Path, id: &str) -> Result<Option<String>, ApiError> {
    let connection = open(path)?;
    connection
        .query_row(
            "SELECT cover_hash FROM tracks WHERE id = ?1 AND cover_hash IS NOT NULL",
            [id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| ApiError::internal(format!("ジャケットを取得できません: {e}")))
}

pub fn upsert(
    path: &Path,
    source_path: &str,
    metadata: &AudioMetadata,
    expected: Option<(&str, &str)>,
) -> Result<Track, ApiError> {
    let mut connection = open(path)?;
    let transaction = connection
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|e| ApiError::internal(format!("カタログ更新を開始できません: {e}")))?;
    if let Some((id, old_path)) = expected {
        let exists: bool = transaction
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM tracks WHERE id = ?1 AND source_path = ?2)",
                params![id, old_path],
                |row| row.get(0),
            )
            .map_err(|e| ApiError::internal(format!("登録状態を確認できません: {e}")))?;
        if !exists {
            return Err(ApiError::new(
                axum::http::StatusCode::CONFLICT,
                "track_changed",
                "曲が削除または変更されました",
            ));
        }
        if source_path != old_path {
            let taken: bool = transaction
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM tracks WHERE source_path = ?1 AND id <> ?2)",
                    params![source_path, id],
                    |row| row.get(0),
                )
                .map_err(|e| ApiError::internal(format!("参照先を確認できません: {e}")))?;
            if taken {
                return Err(ApiError::new(
                    axum::http::StatusCode::CONFLICT,
                    "source_path_in_use",
                    "指定されたファイルはすでに登録されています",
                ));
            }
            transaction
                .execute(
                    "UPDATE tracks SET source_path = ?1 WHERE id = ?2",
                    params![source_path, id],
                )
                .map_err(|e| ApiError::internal(format!("参照先を更新できません: {e}")))?;
        }
    }
    let artwork = metadata.cover.as_ref().map(|(mime, data)| (*mime, data.as_slice(), cover_hash(data)));
    if let Some((_, data, hash)) = &artwork {
        transaction
            .execute("INSERT OR IGNORE INTO covers(hash, data) VALUES (?1, ?2)", params![hash, data])
            .map_err(|e| ApiError::internal(format!("ジャケットを保存できません: {e}")))?;
    }
    transaction
        .execute(
            "INSERT INTO tracks (
                 id, source_path, title, artist, album_artist, album, genre, year,
                 track_number, disc_number, duration_ms, format, bitrate_kbps,
                 sample_rate_hz, channels, file_size, cover_mime, cover_hash, composer
             ) VALUES (
                 ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19
             )
             ON CONFLICT(source_path) DO UPDATE SET
                 title = excluded.title,
                 artist = excluded.artist,
                 album_artist = excluded.album_artist,
                 album = excluded.album,
                 genre = excluded.genre,
                 year = excluded.year,
                 track_number = excluded.track_number,
                 disc_number = excluded.disc_number,
                 duration_ms = excluded.duration_ms,
                 format = excluded.format,
                 bitrate_kbps = excluded.bitrate_kbps,
                 sample_rate_hz = excluded.sample_rate_hz,
                 channels = excluded.channels,
                 file_size = excluded.file_size,
                 source_missing = 0,
                 cover_mime = excluded.cover_mime,
                 cover_hash = excluded.cover_hash,
                 composer = excluded.composer,
                 updated_at = CURRENT_TIMESTAMP",
            params![
                uuid::Uuid::new_v4().to_string(),
                source_path,
                metadata.title,
                metadata.artist,
                metadata.album_artist,
                metadata.album,
                metadata.genre,
                metadata.year,
                metadata.track_number,
                metadata.disc_number,
                metadata.duration_ms,
                metadata.format,
                metadata.bitrate_kbps,
                metadata.sample_rate_hz,
                metadata.channels,
                metadata.file_size,
                artwork.as_ref().map(|(mime, _, _)| *mime),
                artwork.as_ref().map(|(_, _, hash)| hash.as_str()),
                metadata.composer,
            ],
        )
        .map_err(|e| ApiError::internal(format!("曲をカタログに登録できません: {e}")))?;
    let track = transaction
        .query_row(
            "SELECT id, source_path, title, artist, album_artist, album, genre, year,
                    track_number, disc_number, duration_ms, format, bitrate_kbps,
                    sample_rate_hz, channels, file_size, added_at, updated_at,
                    source_missing, cover_hash IS NOT NULL, content_hash, cover_hash, composer
             FROM tracks WHERE source_path = ?1",
            [source_path],
            row_to_track,
        )
        .map_err(|e| ApiError::internal(format!("登録した曲を読み直せません: {e}")))?;
    transaction
        .commit()
        .map_err(|e| ApiError::internal(format!("カタログ更新を確定できません: {e}")))?;
    Ok(track)
}

pub fn delete(path: &Path, id: &str) -> Result<bool, ApiError> {
    let connection = open(path)?;
    connection
        .execute("DELETE FROM tracks WHERE id = ?1", [id])
        .map(|changed| changed > 0)
        .map_err(|e| ApiError::internal(format!("ライブラリ登録を解除できません: {e}")))
}

// 曲の内容のハッシュを保存する。取り込みのとき、ファイルを読みながら計算した値を入れる。
pub fn set_content_hash(path: &Path, id: &str, hash: &str) -> Result<(), ApiError> {
    let connection = open(path)?;
    connection
        .execute(
            "UPDATE tracks SET content_hash = ?2 WHERE id = ?1",
            rusqlite::params![id, hash],
        )
        .map_err(|e| ApiError::internal(format!("内容のハッシュを保存できません: {e}")))?;
    Ok(())
}

/// ファイルの変更の見張りに使う、1 曲分の情報
pub struct WatchRow {
    pub id: String,
    pub source_path: String,
    /// 登録したときのファイルの大きさ
    pub file_size: u64,
    /// 登録したときのファイルの更新日時（ミリ秒）。まだ無い（古い DB から移行した）曲は None
    pub modified_ms: Option<i64>,
    pub missing: bool,
}

/// 見張る曲を、ID の小さい順に、`after` より後ろから最大 `limit` 件返す。参照切れの曲も含む（ファイルが戻ったかを見るため）
pub fn watch_rows(path: &Path, after: &str, limit: u32) -> Result<Vec<WatchRow>, ApiError> {
    let connection = open(path)?;
    let mut statement = connection
        .prepare(
            "SELECT id, source_path, file_size, source_modified_ms, source_missing FROM tracks WHERE id > ?1 ORDER BY id LIMIT ?2",
        )
        .map_err(|e| ApiError::internal(format!("見張る曲を取得できません: {e}")))?;
    let rows = statement
        .query_map(params![after, limit], |row| {
            Ok(WatchRow {
                id: row.get(0)?,
                source_path: row.get(1)?,
                file_size: row.get::<_, i64>(2)?.max(0) as u64,
                modified_ms: row.get(3)?,
                missing: row.get(4)?,
            })
        })
        .map_err(|e| ApiError::internal(format!("見張る曲を取得できません: {e}")))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| ApiError::internal(format!("見張る曲を取得できません: {e}")))?;
    Ok(rows)
}

/// 曲のファイルの更新日時（ミリ秒）を保存する。登録・読み直しのとき、ファイルを読む前に測った値を入れる
pub fn set_source_modified(path: &Path, id: &str, modified_ms: i64) -> Result<(), ApiError> {
    open(path)?
        .execute("UPDATE tracks SET source_modified_ms = ?2 WHERE id = ?1", params![id, modified_ms])
        .map_err(|e| ApiError::internal(format!("ファイルの更新日時を保存できません: {e}")))?;
    Ok(())
}

// ハッシュがまだ無い曲（参照切れでないもの）を、ID の小さい順に最大 limit 件返す（ハッシュの後付け用）。
pub fn tracks_without_hash(path: &Path, limit: u32) -> Result<Vec<(String, String)>, ApiError> {
    let connection = open(path)?;
    let mut statement = connection
        .prepare(
            "SELECT id, source_path FROM tracks WHERE content_hash IS NULL AND source_missing = 0 ORDER BY id LIMIT ?1",
        )
        .map_err(|e| ApiError::internal(format!("ハッシュ未計算の曲を探せません: {e}")))?;
    let rows = statement
        .query_map([limit], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))
        .map_err(|e| ApiError::internal(format!("ハッシュ未計算の曲を探せません: {e}")))?;
    rows.map(|row| row.map_err(|e| ApiError::internal(format!("曲情報を読み込めません: {e}"))))
        .collect()
}

// 同期の一覧のページ。after より後の曲を ID 順に最大 limit 件返す。
// プレイリストは最初のページ（after が無いとき）だけ返す。次のページがあれば next_after に最後の曲の ID を入れる。
pub fn sync_manifest_page(path: &Path, after: Option<&str>, limit: u32) -> Result<SyncManifest, ApiError> {
    let connection = open(path)?;
    let err = |e: rusqlite::Error| ApiError::internal(format!("同期の一覧を作れません: {e}"));
    // 一件多く読んで、次のページがあるかを判定する
    let fetch = i64::from(limit) + 1;
    let mut statement = connection
        .prepare(
            "SELECT id, source_path, content_hash, title, artist, album_artist, album, updated_at
             FROM tracks WHERE (?1 IS NULL OR id > ?1) ORDER BY id LIMIT ?2",
        )
        .map_err(err)?;
    let mut tracks = statement
        .query_map(rusqlite::params![after, fetch], |row| {
            Ok(SyncTrack {
                id: row.get(0)?,
                source_path: row.get(1)?,
                content_hash: row.get(2)?,
                title: row.get(3)?,
                artist: row.get(4)?,
                album_artist: row.get(5)?,
                album: row.get(6)?,
                updated_at: row.get(7)?,
            })
        })
        .map_err(err)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(err)?;
    let next_after = if tracks.len() > limit as usize {
        tracks.truncate(limit as usize);
        tracks.last().map(|t| t.id.clone())
    } else {
        None
    };
    let playlists = if after.is_none() {
        let mut heads_statement = connection
            .prepare("SELECT id, name, updated_at FROM playlists ORDER BY sort_order, created_at, id")
            .map_err(err)?;
        let heads = heads_statement
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                ))
            })
            .map_err(err)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(err)?;
        let mut entries_statement = connection
            .prepare("SELECT track_id FROM playlist_entries WHERE playlist_id = ?1 ORDER BY position")
            .map_err(err)?;
        let mut playlists = Vec::with_capacity(heads.len());
        for (id, name, updated_at) in heads {
            let track_ids = entries_statement
                .query_map([&id], |row| row.get::<_, String>(0))
                .map_err(err)?
                .collect::<Result<Vec<_>, _>>()
                .map_err(err)?;
            playlists.push(SyncPlaylist {
                id,
                name,
                updated_at,
                track_ids,
            });
        }
        playlists
    } else {
        Vec::new()
    };
    Ok(SyncManifest {
        tracks,
        playlists,
        next_after,
    })
}

// 同期の一覧：曲と、プレイリスト（並び順つき）をまとめて返す（全件）。
pub fn sync_manifest(path: &Path) -> Result<SyncManifest, ApiError> {
    let connection = open(path)?;
    let err = |e: rusqlite::Error| ApiError::internal(format!("同期の一覧を作れません: {e}"));
    let mut tracks_statement = connection
        .prepare(
            "SELECT id, source_path, content_hash, title, artist, album_artist, album, updated_at
             FROM tracks ORDER BY id",
        )
        .map_err(err)?;
    let tracks = tracks_statement
        .query_map([], |row| {
            Ok(SyncTrack {
                id: row.get(0)?,
                source_path: row.get(1)?,
                content_hash: row.get(2)?,
                title: row.get(3)?,
                artist: row.get(4)?,
                album_artist: row.get(5)?,
                album: row.get(6)?,
                updated_at: row.get(7)?,
            })
        })
        .map_err(err)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(err)?;

    let mut playlists_statement = connection
        .prepare("SELECT id, name, updated_at FROM playlists ORDER BY sort_order, created_at, id")
        .map_err(err)?;
    let heads = playlists_statement
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
            ))
        })
        .map_err(err)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(err)?;
    let mut entries_statement = connection
        .prepare("SELECT track_id FROM playlist_entries WHERE playlist_id = ?1 ORDER BY position")
        .map_err(err)?;
    let mut playlists = Vec::with_capacity(heads.len());
    for (id, name, updated_at) in heads {
        let track_ids = entries_statement
            .query_map([&id], |row| row.get::<_, String>(0))
            .map_err(err)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(err)?;
        playlists.push(SyncPlaylist {
            id,
            name,
            updated_at,
            track_ids,
        });
    }
    Ok(SyncManifest {
        tracks,
        playlists,
        next_after: None,
    })
}

// 同じ内容のハッシュを持つ曲を探す（端末とサーバーで同じ曲を見分けるのに使う）。
pub fn find_by_content_hash(path: &Path, hash: &str) -> Result<Vec<Track>, ApiError> {
    let connection = open(path)?;
    let mut statement = connection
        .prepare(
            "SELECT id, source_path, title, artist, album_artist, album, genre, year,
                    track_number, disc_number, duration_ms, format, bitrate_kbps,
                    sample_rate_hz, channels, file_size, added_at, updated_at,
                    source_missing, cover_hash IS NOT NULL, content_hash, cover_hash, composer
             FROM tracks WHERE content_hash = ?1 ORDER BY id",
        )
        .map_err(|e| ApiError::internal(format!("ハッシュで曲を探せません: {e}")))?;
    let rows = statement
        .query_map([hash], row_to_track)
        .map_err(|e| ApiError::internal(format!("ハッシュで曲を探せません: {e}")))?;
    rows.map(|row| row.map_err(|e| ApiError::internal(format!("曲情報を読み込めません: {e}"))))
        .collect()
}

fn row_to_track(row: &rusqlite::Row<'_>) -> rusqlite::Result<Track> {
    Ok(Track {
        id: row.get(0)?,
        source_path: row.get(1)?,
        title: row.get(2)?,
        artist: row.get(3)?,
        album_artist: row.get(4)?,
        album: row.get(5)?,
        genre: row.get(6)?,
        year: row.get(7)?,
        track_number: row.get(8)?,
        disc_number: row.get(9)?,
        duration_ms: row.get(10)?,
        format: row.get(11)?,
        bitrate_kbps: row.get(12)?,
        sample_rate_hz: row.get(13)?,
        channels: row.get(14)?,
        file_size: row.get(15)?,
        added_at: row.get(16)?,
        updated_at: row.get(17)?,
        source_missing: row.get(18)?,
        has_cover: row.get(19)?,
        content_hash: row.get(20)?,
        cover_hash: row.get(21)?,
        composer: row.get(22)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn metadata_with_cover(cover: Option<Vec<u8>>) -> AudioMetadata {
        AudioMetadata {
            title: Some("曲".into()),
            artist: None,
            album_artist: None,
            composer: None,
            album: Some("アルバム".into()),
            genre: None,
            year: None,
            track_number: None,
            disc_number: None,
            duration_ms: 1,
            format: "Flac".into(),
            bitrate_kbps: None,
            sample_rate_hz: None,
            channels: None,
            file_size: 1,
            cover: cover.map(|data| ("image/png", data)),
        }
    }

    #[test]
    fn same_artwork_gets_the_same_cover_hash() {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("catalog.sqlite");
        initialize(&db).unwrap();
        let a = upsert(&db, "a.flac", &metadata_with_cover(Some(vec![1, 2, 3])), None).unwrap();
        let b = upsert(&db, "b.flac", &metadata_with_cover(Some(vec![1, 2, 3])), None).unwrap();
        let c = upsert(&db, "c.flac", &metadata_with_cover(Some(vec![9, 9, 9])), None).unwrap();
        let none = upsert(&db, "d.flac", &metadata_with_cover(None), None).unwrap();
        assert_eq!(a.cover_hash.as_deref().map(str::len), Some(16));
        assert_eq!(a.cover_hash, b.cover_hash);
        assert_ne!(a.cover_hash, c.cover_hash);
        assert_eq!(none.cover_hash, None);
        // 取り込み直しでジャケットが替われば、指紋も替わる
        let changed = upsert(&db, "a.flac", &metadata_with_cover(Some(vec![9, 9, 9])), Some((&a.id, "a.flac"))).unwrap();
        assert_eq!(changed.cover_hash, c.cover_hash);
        assert_eq!(list(&db, None, 10, 0).unwrap().0.iter().filter(|t| t.cover_hash.is_some()).count(), 3);
    }

    fn cover_count(db: &Path) -> i64 {
        Connection::open(db).unwrap().query_row("SELECT count(*) FROM covers", [], |row| row.get(0)).unwrap()
    }

    #[test]
    fn artwork_is_stored_once_and_removed_when_no_track_uses_it() {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("catalog.sqlite");
        initialize(&db).unwrap();
        let a = upsert(&db, "a.flac", &metadata_with_cover(Some(vec![1, 2, 3])), None).unwrap();
        let b = upsert(&db, "b.flac", &metadata_with_cover(Some(vec![1, 2, 3])), None).unwrap();
        assert_eq!(cover_count(&db), 1);
        // 片方の画像を替えても、もう片方が使う画像は残る
        upsert(&db, "a.flac", &metadata_with_cover(Some(vec![7])), Some((&a.id, "a.flac"))).unwrap();
        assert_eq!(cover_count(&db), 2);
        assert_eq!(cover(&db, &b.id).unwrap().unwrap().1, vec![1, 2, 3]);
        // 画像が無くなった・曲を消した → 使われない画像は残らない
        upsert(&db, "a.flac", &metadata_with_cover(None), Some((&a.id, "a.flac"))).unwrap();
        assert_eq!(cover_count(&db), 1);
        Connection::open(&db).unwrap().execute("DELETE FROM tracks WHERE id = ?1", [&b.id]).unwrap();
        assert_eq!(cover_count(&db), 0);
    }

    #[test]
    fn upgrading_from_version_10_fills_hashes_and_keeps_one_copy_of_each_artwork() {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("catalog.sqlite");
        initialize(&db).unwrap();
        let with = upsert(&db, "a.flac", &metadata_with_cover(Some(vec![4, 5, 6])), None).unwrap();
        let without = upsert(&db, "b.flac", &metadata_with_cover(None), None).unwrap();
        let same = upsert(&db, "c.flac", &metadata_with_cover(Some(vec![4, 5, 6])), None).unwrap();
        // 版 10 のころの DB にする（画像は曲ごとに持ち、指紋の列が無い）
        let connection = Connection::open(&db).unwrap();
        connection
            .execute_batch(
                "ALTER TABLE tracks ADD COLUMN cover_data BLOB;
                 UPDATE tracks SET cover_data = (SELECT data FROM covers WHERE hash = cover_hash);
                 DROP TRIGGER covers_drop_after_delete;
                 DROP TRIGGER covers_drop_after_change;
                 DROP INDEX tracks_cover_hash;
                 DROP TABLE covers;
                 ALTER TABLE tracks DROP COLUMN cover_hash;
                 PRAGMA user_version = 10;",
            )
            .unwrap();
        drop(connection);
        initialize(&db).unwrap();
        let version: i64 = Connection::open(&db).unwrap().query_row("PRAGMA user_version", [], |row| row.get(0)).unwrap();
        assert_eq!(version, 18); // そのあとの移行も続けて、最新の版まで上がる
        assert_eq!(get(&db, &with.id).unwrap().unwrap().cover_hash, Some(cover_hash(&[4, 5, 6])));
        assert_eq!(get(&db, &without.id).unwrap().unwrap().cover_hash, None);
        assert_eq!(cover_count(&db), 1); // 同じ画像は 1 つになる
        assert_eq!(cover(&db, &same.id).unwrap().unwrap().1, vec![4, 5, 6]);
        // 2 回目は何もしない（列を足し直さない）
        initialize(&db).unwrap();
    }

    #[test]
    fn catalog_keeps_identity_and_removes_only_catalog_data() {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("catalog.sqlite");
        let source = dir.path().join("audio.flac");
        std::fs::write(&source, b"original audio").unwrap();
        initialize(&db).unwrap();
        initialize(&db).unwrap();
        let metadata = AudioMetadata {
            title: Some("曲名".into()),
            artist: None,
            album_artist: None,
            composer: None,
            album: None,
            genre: None,
            year: None,
            track_number: None,
            disc_number: None,
            duration_ms: 123,
            format: "Flac".into(),
            bitrate_kbps: None,
            sample_rate_hz: None,
            channels: None,
            file_size: 14,
            cover: Some(("image/png", vec![1, 2, 3])),
        };
        let track = upsert(&db, "audio.flac", &metadata, None).unwrap();
        assert!(track.has_cover);
        set_source_missing(&db, &track.id, "audio.flac", true).unwrap();
        assert!(get(&db, &track.id).unwrap().unwrap().source_missing);
        let rescanned = upsert(
            &db,
            "audio.flac",
            &metadata,
            Some((&track.id, "audio.flac")),
        )
        .unwrap();
        assert_eq!(rescanned.id, track.id);
        assert!(!rescanned.source_missing);
        assert_eq!(cover(&db, &track.id).unwrap().unwrap().1, vec![1, 2, 3]);
        assert_eq!(list(&db, Some("曲名"), 10, 0).unwrap().1, 1);
        let moved = upsert(
            &db,
            "moved.flac",
            &metadata,
            Some((&track.id, "audio.flac")),
        )
        .unwrap();
        assert_eq!(moved.id, track.id);
        assert_eq!(moved.source_path, "moved.flac");
        set_source_missing(&db, &track.id, "audio.flac", true).unwrap();
        assert!(!get(&db, &track.id).unwrap().unwrap().source_missing);
        let other = upsert(&db, "other.flac", &metadata, None).unwrap();
        assert!(upsert(
            &db,
            "other.flac",
            &metadata,
            Some((&track.id, "moved.flac"))
        )
        .is_err());
        assert_eq!(
            get(&db, &track.id).unwrap().unwrap().source_path,
            "moved.flac"
        );
        assert_eq!(
            get(&db, &other.id).unwrap().unwrap().source_path,
            "other.flac"
        );
        assert!(delete(&db, &track.id).unwrap());
        assert_eq!(std::fs::read(source).unwrap(), b"original audio");
        assert!(upsert(
            &db,
            "audio.flac",
            &metadata,
            Some((&track.id, "audio.flac"))
        )
        .is_err());
    }
}

#[cfg(test)]
mod content_hash_tests {
    use super::*;

    fn metadata(title: &str) -> AudioMetadata {
        AudioMetadata {
            title: Some(title.into()),
            artist: None,
            album_artist: None,
            composer: None,
            album: None,
            genre: None,
            year: None,
            track_number: None,
            disc_number: None,
            duration_ms: 1000,
            format: "Flac".into(),
            bitrate_kbps: None,
            sample_rate_hz: None,
            channels: None,
            file_size: 3,
            cover: None,
        }
    }

    #[test]
    fn content_hash_is_stored_and_found_only_for_the_same_hash() {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("catalog.sqlite");
        initialize(&db).unwrap();
        let track = upsert(&db, "a.flac", &metadata("A"), None).unwrap();
        let other = upsert(&db, "b.flac", &metadata("B"), None).unwrap();
        let hash = "a".repeat(64);
        set_content_hash(&db, &track.id, &hash).unwrap();

        let found = find_by_content_hash(&db, &hash).unwrap();
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].id, track.id);
        assert_eq!(found[0].content_hash.as_deref(), Some(hash.as_str()));
        // 別の曲はハッシュを持たないので、見つからない
        assert!(get(&db, &other.id).unwrap().unwrap().content_hash.is_none());
        assert!(find_by_content_hash(&db, &"b".repeat(64)).unwrap().is_empty());
    }

    #[test]
    fn composer_is_stored_and_updated_on_reimport() {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("catalog.sqlite");
        initialize(&db).unwrap();
        let mut tagged = metadata("A");
        tagged.composer = Some("作曲者A; 作曲者B".into());
        let track = upsert(&db, "a.flac", &tagged, None).unwrap();
        assert_eq!(get(&db, &track.id).unwrap().unwrap().composer.as_deref(), Some("作曲者A; 作曲者B"));
        // 取り込み直したときは、タグの今の値に入れ替わる（タグから消えたら null に戻る）
        upsert(&db, "a.flac", &metadata("A"), None).unwrap();
        assert!(get(&db, &track.id).unwrap().unwrap().composer.is_none());
    }

    #[test]
    fn backfill_lists_only_tracks_without_hash_that_are_not_missing() {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("catalog.sqlite");
        initialize(&db).unwrap();
        let hashed = upsert(&db, "a.flac", &metadata("A"), None).unwrap();
        let pending = upsert(&db, "b.flac", &metadata("B"), None).unwrap();
        let missing = upsert(&db, "c.flac", &metadata("C"), None).unwrap();
        set_content_hash(&db, &hashed.id, &"c".repeat(64)).unwrap();
        set_source_missing(&db, &missing.id, "c.flac", true).unwrap();

        // ハッシュがあるもの・参照切れのものは対象外
        let targets = tracks_without_hash(&db, 10).unwrap();
        assert_eq!(targets, vec![(pending.id.clone(), "b.flac".to_string())]);
        // 件数の上限も効く
        assert_eq!(tracks_without_hash(&db, 0).unwrap().len(), 0);
    }

    #[test]
    fn sync_manifest_lists_tracks_and_playlists_in_playlist_order() {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("catalog.sqlite");
        initialize(&db).unwrap();
        let first = upsert(&db, "a.flac", &metadata("A"), None).unwrap();
        let second = upsert(&db, "b.flac", &metadata("B"), None).unwrap();
        set_content_hash(&db, &first.id, &"d".repeat(64)).unwrap();
        {
            let connection = open(&db).unwrap();
            connection
                .execute(
                    "INSERT INTO playlists (id, name) VALUES ('pl1', '朝')",
                    [],
                )
                .unwrap();
            // 並びは position どおり（追加順ではない）
            connection
                .execute(
                    "INSERT INTO playlist_entries (playlist_id, position, track_id) VALUES ('pl1', 1, ?1), ('pl1', 2, ?2)",
                    rusqlite::params![second.id, first.id],
                )
                .unwrap();
        }

        let manifest = sync_manifest(&db).unwrap();
        assert_eq!(manifest.tracks.len(), 2);
        let tracked = manifest.tracks.iter().find(|t| t.id == first.id).unwrap();
        assert_eq!(tracked.content_hash.as_deref(), Some("d".repeat(64).as_str()));
        let untracked = manifest.tracks.iter().find(|t| t.id == second.id).unwrap();
        assert!(untracked.content_hash.is_none());
        assert_eq!(manifest.playlists.len(), 1);
        assert_eq!(manifest.playlists[0].name, "朝");
        assert_eq!(
            manifest.playlists[0].track_ids,
            vec![second.id.clone(), first.id.clone()]
        );
    }
}

#[cfg(test)]
mod paging_tests {
    use super::*;

    fn metadata(title: &str) -> AudioMetadata {
        AudioMetadata {
            title: Some(title.into()),
            artist: None,
            album_artist: None,
            composer: None,
            album: None,
            genre: None,
            year: None,
            track_number: None,
            disc_number: None,
            duration_ms: 1000,
            format: "Flac".into(),
            bitrate_kbps: None,
            sample_rate_hz: None,
            channels: None,
            file_size: 3,
            cover: None,
        }
    }

    #[test]
    fn upgrading_from_13_adds_rescan_columns() {
        let directory = tempfile::tempdir().unwrap();
        let db_path = directory.path().join("catalog.sqlite");
        initialize(&db_path).unwrap();
        let conn = open(&db_path).unwrap();
        // 公開中のサーバーと同じ版 13（読み直し用の列が無い）の状態に戻す
        conn.execute_batch("ALTER TABLE import_jobs DROP COLUMN rescan; ALTER TABLE import_job_items DROP COLUMN track_id; PRAGMA user_version = 13;").unwrap();
        drop(conn);
        initialize(&db_path).unwrap();
        let conn = open(&db_path).unwrap();
        conn.prepare("SELECT rescan FROM import_jobs").unwrap();
        conn.prepare("SELECT track_id FROM import_job_items").unwrap();
        let version: i64 = conn.query_row("PRAGMA user_version", [], |row| row.get(0)).unwrap();
        assert_eq!(version, 18);
    }

    #[test]
    fn manifest_pages_walk_all_tracks_and_send_playlists_once() {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("catalog.sqlite");
        initialize(&db).unwrap();
        let mut ids = Vec::new();
        for name in ["a.flac", "b.flac", "c.flac"] {
            ids.push(upsert(&db, name, &metadata(name), None).unwrap().id);
        }
        {
            let connection = open(&db).unwrap();
            connection
                .execute("INSERT INTO playlists (id, name) VALUES ('pl1', '朝')", [])
                .unwrap();
        }

        // 1 ページ目：2 件。次があるので next_after が付き、プレイリストも入る
        let first = sync_manifest_page(&db, None, 2).unwrap();
        assert_eq!(first.tracks.len(), 2);
        assert_eq!(first.playlists.len(), 1);
        let cursor = first.next_after.clone().expect("次のページがある");
        assert_eq!(cursor, first.tracks[1].id);

        // 2 ページ目：残りの 1 件。next_after は無く、プレイリストは入らない
        let second = sync_manifest_page(&db, Some(&cursor), 2).unwrap();
        assert_eq!(second.tracks.len(), 1);
        assert!(second.playlists.is_empty());
        assert!(second.next_after.is_none());

        // すべてのページを合わせると、曲は重複も欠けもなく全件になる
        let mut all: Vec<String> = first.tracks.iter().chain(second.tracks.iter()).map(|t| t.id.clone()).collect();
        all.sort();
        let mut expected = ids.clone();
        expected.sort();
        assert_eq!(all, expected);
    }

    // 並び順の列がまだ無い古い DB を開くと、今までの並び（作った順）のまま番号が振られる
    #[test]
    fn old_playlists_keep_their_order_when_sort_order_is_added() {
        let dir = tempfile::tempdir().unwrap();
        let db_path = dir.path().join("catalog.sqlite");
        initialize(&db_path).unwrap();
        let conn = open(&db_path).unwrap();
        // 版 9（並び順の列が無い）の状態に戻す
        conn.execute_batch("ALTER TABLE playlists DROP COLUMN sort_order; ALTER TABLE tracks ADD COLUMN cover_data BLOB; PRAGMA user_version = 9;").unwrap();
        for (id, name, at) in [("b", "二番目", "2026-11-02 00:00:00"), ("a", "一番目", "2026-11-01 00:00:00"), ("c", "三番目", "2026-11-03 00:00:00")] {
            conn.execute("INSERT INTO playlists(id, name, created_at) VALUES (?1, ?2, ?3)", rusqlite::params![id, name, at]).unwrap();
        }
        drop(conn);
        initialize(&db_path).unwrap();
        let conn = open(&db_path).unwrap();
        let mut statement = conn.prepare("SELECT name FROM playlists ORDER BY sort_order").unwrap();
        let names: Vec<String> = statement.query_map([], |row| row.get(0)).unwrap().collect::<Result<_, _>>().unwrap();
        assert_eq!(names, ["一番目", "二番目", "三番目"]);
        let version: i64 = conn.query_row("PRAGMA user_version", [], |row| row.get(0)).unwrap();
        assert_eq!(version, 18); // そのあとの移行も続けて、最新の版まで上がる
    }
}
