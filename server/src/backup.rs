// サーバーのバックアップ。プレイリスト・同期している記録（お気に入り・スター・再生の記録）・再生履歴を、
// 1 つの JSON ファイルに書き出し、あとから戻せるようにする。
//
// 曲は「曲の ID」ではなく「曲の参照（内容の指紋・パス・曲名など）」で書く。曲の ID は、取り込みのたびにサーバーが
// 付けるので、DB を作り直すと変わってしまう。復元のときは、今のカタログから、
//   1. 内容の指紋（content_hash）が同じ曲
//   2. なければ、曲名・アーティスト名・アルバム名が同じで、長さがほぼ同じ曲
// の順に探して、新しい ID につなぎ直す。パス（フォルダ構成）が変わっていても、指紋が同じなら同じ曲として見つかる。
//
// 曲のカタログ・音声・ジャケット・解析結果は入れない（音楽フォルダから作り直せる）。

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, Path as AxumPath, Query, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use rusqlite::{params, Connection, TransactionBehavior};
use serde::{Deserialize, Serialize};

use crate::api::AppState;
use crate::backup_crypto;
use crate::database;
use crate::error::ApiError;
use crate::game_sync::{self, GameRecord};
use crate::listening_sync::{self, Record};

pub const FORMAT: &str = "mujica-server";
const VERSION: u32 = 1;
/// 読み込めるバックアップの大きさの上限
const MAX_BYTES: usize = 128 * 1024 * 1024;
/// プレイリストの古い版を残す数（playlists.rs と同じ）
const KEEP_VERSIONS: usize = 10;
/// 復元の結果に載せる「見つからなかった曲」の数の上限（合計の数は別に数える）
const UNMATCHED_LIMIT: usize = 200;
/// 曲名で探すとき、長さの違いをこれ（ミリ秒）まで同じとみなす
const DURATION_TOLERANCE_MS: i64 = 1000;
/// 自動バックアップを確かめる間隔
const CHECK_INTERVAL: Duration = Duration::from_secs(60 * 60);
const FILE_PREFIX: &str = "mujica-backup-";
/// 復元の前の控えの名前の目印（`mujica-backup-before-restore-<日時>.json`）
const BEFORE_RESTORE: &str = "before-restore-";
/// 復元の前の控えを残す数
const KEEP_BEFORE_RESTORE: usize = 3;

fn failed(e: rusqlite::Error) -> ApiError {
    ApiError::internal(format!("バックアップのために DB を読み書きできません: {e}"))
}

// ---- 形式 ----

/// 曲の参照。ID の代わりに、別のカタログでも同じ曲を見つけられる情報を持つ
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct TrackRef {
    /// ファイル全体の SHA-256。パスや曲の ID が変わっても、中身が同じなら同じ値になる
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub content_hash: Option<String>,
    /// 音楽フォルダからの相対パス（どこにあったかの参考。指紋が合えばパスは問わない）
    #[serde(default)]
    pub path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub artist: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub album: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duration_ms: Option<i64>,
}

#[derive(Serialize, Deserialize, Debug)]
pub struct BackupVersion {
    pub name: String,
    #[serde(default)]
    pub saved_at: String,
    /// 曲の番号（`Backup::tracks` の何番目か）
    pub tracks: Vec<usize>,
}

#[derive(Serialize, Deserialize, Debug)]
pub struct BackupPlaylist {
    pub name: String,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub updated_at: String,
    /// 曲の番号（`Backup::tracks` の何番目か）。曲順のとおり
    pub tracks: Vec<usize>,
    /// 上書きする前の古い版（古いものから並ぶ）
    #[serde(default)]
    pub versions: Vec<BackupVersion>,
}

#[derive(Serialize, Deserialize, Debug)]
pub struct BackupHistory {
    /// 曲の番号（`Backup::tracks` の何番目か）
    pub track: usize,
    #[serde(default)]
    pub played_at: String,
}

#[derive(Serialize, Deserialize, Debug)]
pub struct Backup {
    pub format: String,
    pub version: u32,
    /// 書き出した時刻（UNIX 時刻のミリ秒）
    pub created_at_ms: i64,
    /// 曲の参照の表。プレイリストと履歴は、ここの番号で曲を指す（同じ曲の情報を、何度も書かないため）。
    /// 使われている曲だけが入る
    #[serde(default)]
    pub tracks: Vec<TrackRef>,
    /// プレイリスト（上から順に並べた順番）
    pub playlists: Vec<BackupPlaylist>,
    #[serde(default)]
    pub history: Vec<BackupHistory>,
    /// 端末の間で同期している記録（お気に入り・スター付き・過去の選曲・再生の記録）。
    /// キーは端末が決めたもので、内容の指紋を使っている。サーバーは中身を解釈しない
    #[serde(default)]
    pub listening: Vec<Record>,
    /// ゲームの記録。この項目が無い前のバックアップは、空として読む
    #[serde(default)]
    pub games: Vec<GameRecord>,
}

impl Backup {
    fn is_empty(&self) -> bool {
        self.playlists.is_empty() && self.history.is_empty() && self.listening.is_empty() && self.games.is_empty()
    }

    /// 曲の番号が、すべて表の中を指しているか
    fn indices_valid(&self) -> bool {
        let limit = self.tracks.len();
        self.playlists
            .iter()
            .all(|p| p.tracks.iter().all(|&i| i < limit) && p.versions.iter().all(|v| v.tracks.iter().all(|&i| i < limit)))
            && self.history.iter().all(|h| h.track < limit)
    }
}

// ---- 書き出し ----

fn all_track_refs(connection: &Connection) -> Result<HashMap<String, TrackRef>, ApiError> {
    let mut statement = connection
        .prepare("SELECT id, content_hash, source_path, title, artist, album, duration_ms FROM tracks")
        .map_err(failed)?;
    let rows = statement
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                TrackRef {
                    content_hash: row.get(1)?,
                    path: row.get(2)?,
                    title: row.get(3)?,
                    artist: row.get(4)?,
                    album: row.get(5)?,
                    duration_ms: row.get(6)?,
                },
            ))
        })
        .map_err(failed)?;
    rows.collect::<rusqlite::Result<HashMap<_, _>>>().map_err(failed)
}

fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

/// 書き出す曲の表。曲の ID から、表の番号を付ける（同じ曲には、同じ番号）
struct TrackTable<'a> {
    all: &'a HashMap<String, TrackRef>,
    index: HashMap<String, usize>,
    used: Vec<TrackRef>,
}

impl TrackTable<'_> {
    fn number(&mut self, id: &str) -> Option<usize> {
        if let Some(&number) = self.index.get(id) {
            return Some(number);
        }
        let track = self.all.get(id)?;
        self.used.push(track.clone());
        self.index.insert(id.to_owned(), self.used.len() - 1);
        Some(self.used.len() - 1)
    }

    fn numbers(&mut self, ids: &[String]) -> Vec<usize> {
        ids.iter().filter_map(|id| self.number(id)).collect()
    }
}

pub fn export(connection: &Connection) -> Result<Backup, ApiError> {
    // 読んでいる間に、プレイリストなどが書き換えられても、つじつまの合った 1 つの時点を書き出す
    // （1 つの読み取りトランザクションの中で、すべての表を読む）
    let snapshot = connection.unchecked_transaction().map_err(failed)?;
    let connection: &Connection = &snapshot;
    let tracks = all_track_refs(connection)?;
    // 使われている曲だけを、表に入れる。曲を消してあとに残った ID（外部キーで、ふつうは起きない）は、飛ばす
    let mut table = TrackTable { all: &tracks, index: HashMap::new(), used: Vec::new() };

    let mut playlists = Vec::new();
    let mut statement = connection
        .prepare("SELECT id, name, created_at, updated_at FROM playlists ORDER BY sort_order, created_at, id")
        .map_err(failed)?;
    let rows = statement
        .query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?, row.get::<_, String>(2)?, row.get::<_, String>(3)?)))
        .map_err(failed)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(failed)?;
    for (id, name, created_at, updated_at) in rows {
        let ids = connection
            .prepare("SELECT track_id FROM playlist_entries WHERE playlist_id = ?1 ORDER BY position")
            .and_then(|mut s| s.query_map([&id], |row| row.get::<_, String>(0))?.collect::<rusqlite::Result<Vec<_>>>())
            .map_err(failed)?;
        let versions = connection
            .prepare("SELECT name, track_ids, saved_at FROM playlist_versions WHERE playlist_id = ?1 ORDER BY id")
            .and_then(|mut s| {
                s.query_map([&id], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?, row.get::<_, String>(2)?)))?
                    .collect::<rusqlite::Result<Vec<_>>>()
            })
            .map_err(failed)?
            .into_iter()
            .map(|(name, raw, saved_at)| {
                let ids: Vec<String> = serde_json::from_str(&raw).unwrap_or_default();
                BackupVersion { name, saved_at, tracks: table.numbers(&ids) }
            })
            .collect();
        playlists.push(BackupPlaylist { name, created_at, updated_at, tracks: table.numbers(&ids), versions });
    }

    let history = connection
        .prepare("SELECT track_id, played_at FROM playback_history ORDER BY id")
        .and_then(|mut s| s.query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))?.collect::<rusqlite::Result<Vec<_>>>())
        .map_err(failed)?
        .into_iter()
        .filter_map(|(id, played_at)| table.number(&id).map(|track| BackupHistory { track, played_at }))
        .collect();

    Ok(Backup {
        format: FORMAT.to_owned(),
        version: VERSION,
        created_at_ms: now_ms(),
        tracks: table.used,
        playlists,
        history,
        listening: listening_sync::all_records(connection)?,
        games: game_sync::all(connection)?,
    })
}

// ---- 曲を探す ----

#[derive(Clone)]
struct Entry {
    id: String,
    path: String,
    missing: bool,
    duration_ms: i64,
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Via {
    Hash,
    Info,
}

fn normalized(text: &Option<String>) -> String {
    text.as_deref().unwrap_or("").trim().to_lowercase()
}

/// 曲名・アーティスト名・アルバム名が同じかを見る鍵。曲名が空なら、探さない
fn info_key(title: &Option<String>, artist: &Option<String>, album: &Option<String>) -> Option<String> {
    let title = normalized(title);
    if title.is_empty() {
        return None;
    }
    Some(format!("{title}\u{1}{}\u{1}{}", normalized(artist), normalized(album)))
}

/// 候補から 1 曲を選ぶ。バックアップと同じパスの曲を優先し、次に、ファイルがある曲を選ぶ
fn pick<'a>(entries: &'a [Entry], path: &str) -> Option<&'a Entry> {
    entries
        .iter()
        .find(|entry| entry.path == path)
        .or_else(|| entries.iter().find(|entry| !entry.missing))
        .or_else(|| entries.first())
}

struct Catalog {
    by_hash: HashMap<String, Vec<Entry>>,
    by_info: HashMap<String, Vec<Entry>>,
}

impl Catalog {
    fn load(connection: &Connection) -> Result<Self, ApiError> {
        let mut statement = connection
            .prepare("SELECT id, content_hash, source_path, title, artist, album, duration_ms, source_missing FROM tracks ORDER BY id")
            .map_err(failed)?;
        let rows = statement
            .query_map([], |row| {
                let title: Option<String> = row.get(3)?;
                let artist: Option<String> = row.get(4)?;
                let album: Option<String> = row.get(5)?;
                Ok((
                    row.get::<_, Option<String>>(1)?,
                    info_key(&title, &artist, &album),
                    Entry { id: row.get(0)?, path: row.get(2)?, duration_ms: row.get(6)?, missing: row.get::<_, i64>(7)? != 0 },
                ))
            })
            .map_err(failed)?;
        let mut catalog = Catalog { by_hash: HashMap::new(), by_info: HashMap::new() };
        for row in rows {
            let (hash, key, entry) = row.map_err(failed)?;
            if let Some(hash) = hash {
                catalog.by_hash.entry(hash).or_default().push(entry.clone());
            }
            if let Some(key) = key {
                catalog.by_info.entry(key).or_default().push(entry);
            }
        }
        Ok(catalog)
    }

    /// 参照に合う曲を探す。副作用はない
    fn lookup(&self, track: &TrackRef) -> Option<(String, Via)> {
        if let Some(entries) = track.content_hash.as_ref().and_then(|hash| self.by_hash.get(hash)) {
            if let Some(entry) = pick(entries, &track.path) {
                return Some((entry.id.clone(), Via::Hash));
            }
        }
        // 指紋が合わないとき（タグの書き換えなどで、ファイルの中身が変わった曲）は、曲の情報で探す
        let key = info_key(&track.title, &track.artist, &track.album)?;
        let entries = self.by_info.get(&key)?;
        let near: Vec<Entry> = entries
            .iter()
            .filter(|entry| track.duration_ms.is_none_or(|wanted| (entry.duration_ms - wanted).abs() <= DURATION_TOLERANCE_MS))
            .cloned()
            .collect();
        pick(&near, &track.path).map(|entry| (entry.id.clone(), Via::Info))
    }
}

/// 復元の結果で、見つからなかった曲
#[derive(Serialize, Debug, Clone)]
pub struct UnmatchedTrack {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub path: String,
}

struct Resolver {
    catalog: Catalog,
    cache: HashMap<(Option<String>, String), Option<String>>,
    matched_by_hash: usize,
    matched_by_info: usize,
    unmatched_total: usize,
    unmatched: Vec<UnmatchedTrack>,
}

impl Resolver {
    /// 結果の数え上げを伴う探し方。同じ参照は、1 回だけ数える
    fn resolve(&mut self, track: &TrackRef) -> Option<String> {
        let key = (track.content_hash.clone(), track.path.clone());
        if let Some(found) = self.cache.get(&key) {
            return found.clone();
        }
        let found = self.catalog.lookup(track);
        match &found {
            Some((_, Via::Hash)) => self.matched_by_hash += 1,
            Some((_, Via::Info)) => self.matched_by_info += 1,
            None => {
                self.unmatched_total += 1;
                if self.unmatched.len() < UNMATCHED_LIMIT {
                    self.unmatched.push(UnmatchedTrack {
                        title: track.title.clone().unwrap_or_default(),
                        artist: track.artist.clone().unwrap_or_default(),
                        album: track.album.clone().unwrap_or_default(),
                        path: track.path.clone(),
                    });
                }
            }
        }
        let id = found.map(|(id, _)| id);
        self.cache.insert(key, id.clone());
        id
    }
}

// ---- 復元 ----

#[derive(Serialize, Default, Debug)]
pub struct Report {
    /// true のときは、確かめただけで、何も書き込んでいない
    pub dry_run: bool,
    pub playlists_created: usize,
    /// 同じ名前で同じ曲順のものが既にあったので、作らなかった数
    pub playlists_skipped: usize,
    /// 同じ名前で内容が違うものが既にあったので、別の名前で作った数
    pub playlists_renamed: usize,
    /// 前回の復元で、見つからなかった曲があったプレイリストに、あとから見つかった曲を補った数
    pub playlists_completed: usize,
    /// プレイリストの中で、見つからなかった曲の数（延べ）
    pub playlist_tracks_missing: usize,
    pub history_added: usize,
    pub history_skipped: usize,
    pub history_unmatched: usize,
    pub listening_records: usize,
    pub matched_by_hash: usize,
    pub matched_by_info: usize,
    pub unmatched_total: usize,
    pub unmatched: Vec<UnmatchedTrack>,
    /// 復元の前に残した、今の状態の控え（ファイル名）。残すものが無ければ、無し
    pub safety_copy: Option<String>,
}

fn parse(bytes: &[u8]) -> Result<Backup, ApiError> {
    let backup: Backup = serde_json::from_slice(bytes)
        .map_err(|_| ApiError::bad_request("invalid_backup", "バックアップのファイルを読み込めません"))?;
    if backup.format != FORMAT {
        return Err(ApiError::bad_request("invalid_backup", "Muj¡c@ サーバーのバックアップではありません"));
    }
    if backup.version != VERSION {
        return Err(ApiError::bad_request("unsupported_backup_version", "このバージョンでは読み込めない形式のバックアップです"));
    }
    if !backup.indices_valid() {
        return Err(ApiError::bad_request("invalid_backup", "バックアップの曲の番号が正しくありません"));
    }
    Ok(backup)
}

/// 今あるプレイリスト
struct Existing {
    id: String,
    name: String,
    created_at: String,
    updated_at: String,
    ids: Vec<String>,
}

fn existing_playlists(connection: &Connection) -> Result<Vec<Existing>, ApiError> {
    let rows = connection
        .prepare("SELECT id, name, created_at, updated_at FROM playlists")
        .and_then(|mut s| {
            s.query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?, row.get::<_, String>(2)?, row.get::<_, String>(3)?))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()
        })
        .map_err(failed)?;
    let mut result = Vec::new();
    for (id, name, created_at, updated_at) in rows {
        let ids = connection
            .prepare("SELECT track_id FROM playlist_entries WHERE playlist_id = ?1 ORDER BY position")
            .and_then(|mut s| s.query_map([&id], |row| row.get::<_, String>(0))?.collect::<rusqlite::Result<Vec<_>>>())
            .map_err(failed)?;
        result.push(Existing { id, name, created_at, updated_at, ids });
    }
    Ok(result)
}

/// small が、big の中に、順番を保ったまま含まれているか（間に、別の曲が入っていてもよい）
fn is_subsequence(small: &[String], big: &[String]) -> bool {
    let mut rest = big.iter();
    small.iter().all(|wanted| rest.any(|candidate| candidate == wanted))
}

/// 既にある名前とぶつからない名前にする（「名前（復元）」「名前（復元 2）」…）
fn free_name(name: &str, taken: &HashSet<String>) -> String {
    let first = format!("{name}（復元）");
    if !taken.contains(&first) {
        return first;
    }
    (2..).map(|n| format!("{name}（復元 {n}）")).find(|candidate| !taken.contains(candidate)).unwrap()
}

/// バックアップを、今のカタログにつなぎ直して戻す。今あるデータは消さず、足し合わせる。
/// dry_run のときは、結果だけを返し、何も書き込まない。
pub fn restore(connection: &mut Connection, backup: &Backup, dry_run: bool) -> Result<Report, ApiError> {
    let mut resolver = Resolver {
        catalog: Catalog::load(connection)?,
        cache: HashMap::new(),
        matched_by_hash: 0,
        matched_by_info: 0,
        unmatched_total: 0,
        unmatched: Vec::new(),
    };
    let mut report = Report { dry_run, listening_records: backup.listening.len(), ..Report::default() };
    // 書き込みを始める前に、記録の形をすべて検査する（途中で失敗して、半分だけ戻った状態にしない）
    listening_sync::validate_records(&backup.listening)?;
    game_sync::validate(&backup.games)?;

    // 端末で同期している記録は、曲の ID を使わない（指紋がキー）ので、そのまま戻す。新しい操作が勝つ
    if !dry_run {
        listening_sync::restore_records(connection, backup.listening.clone())?;
        // ゲームの記録は足し合わせるだけ（同じ記録は増えない）
        game_sync::add(connection, &backup.games)?;
    }

    // dry_run のときは、コミットせずに捨てる（書き込みは、すべて取り消される）
    let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate).map_err(failed)?;

    let mut existing = existing_playlists(&transaction)?;
    let mut names: HashSet<String> = existing.iter().map(|e| e.name.clone()).collect();
    for playlist in &backup.playlists {
        let ids: Vec<String> = playlist
            .tracks
            .iter()
            .filter_map(|&number| {
                let found = resolver.resolve(&backup.tracks[number]);
                if found.is_none() {
                    report.playlist_tracks_missing += 1;
                }
                found
            })
            .collect();
        let wanted = if playlist.name.trim().is_empty() { "復元したプレイリスト".to_owned() } else { playlist.name.clone() };
        let restored_prefix = format!("{wanted}（復元");
        let named_so = |e: &Existing| e.name == wanted || e.name.starts_with(&restored_prefix);
        // 前に戻した（または、元からある）プレイリストか。名前と、作成・更新の日時が、バックアップと同じで、
        // その後、だれも変えていないもの。見つからない曲があって、一部だけ戻したときの、続きに使う
        let same_origin = |e: &Existing| {
            !playlist.created_at.is_empty() && named_so(e) && e.created_at == playlist.created_at && e.updated_at == playlist.updated_at
        };
        if let Some(position) = existing.iter().position(|e| same_origin(e)) {
            if existing[position].ids == ids {
                report.playlists_skipped += 1;
                continue;
            }
            if is_subsequence(&existing[position].ids, &ids) {
                // あとから曲を取り込んだので、前回は見つからなかった曲を、補う（更新日時は変えない）
                let id = existing[position].id.clone();
                if !dry_run {
                    transaction.execute("DELETE FROM playlist_entries WHERE playlist_id = ?1", [&id]).map_err(failed)?;
                    for (position, track_id) in ids.iter().enumerate() {
                        transaction
                            .execute("INSERT INTO playlist_entries(playlist_id, position, track_id) VALUES (?1, ?2, ?3)", params![id, position as i64, track_id])
                            .map_err(failed)?;
                    }
                }
                existing[position].ids = ids;
                report.playlists_completed += 1;
                continue;
            }
        }
        // 名前も内容も同じものが、既にあれば、作り直さない（前に戻した分「名前（復元）」を含む）
        if existing.iter().any(|e| named_so(e) && e.ids == ids) {
            report.playlists_skipped += 1;
            continue;
        }
        let name = if names.contains(&wanted) {
            report.playlists_renamed += 1;
            free_name(&wanted, &names)
        } else {
            wanted
        };
        names.insert(name.clone());
        let id = uuid::Uuid::new_v4().to_string();
        transaction
            .execute(
                "INSERT INTO playlists(id, name, created_at, updated_at, sort_order)
                 VALUES (?1, ?2, COALESCE(NULLIF(?3, ''), CURRENT_TIMESTAMP), COALESCE(NULLIF(?4, ''), CURRENT_TIMESTAMP),
                         COALESCE((SELECT MAX(sort_order) FROM playlists), -1) + 1)",
                params![id, name, playlist.created_at, playlist.updated_at],
            )
            .map_err(failed)?;
        for (position, track_id) in ids.iter().enumerate() {
            transaction
                .execute("INSERT INTO playlist_entries(playlist_id, position, track_id) VALUES (?1, ?2, ?3)", params![id, position as i64, track_id])
                .map_err(failed)?;
        }
        // 古い版は、新しいほうから 10 件だけ戻す。見つからない曲は、報告に数えず、黙って飛ばす
        let skip = playlist.versions.len().saturating_sub(KEEP_VERSIONS);
        for version in playlist.versions.iter().skip(skip) {
            let version_ids: Vec<String> = version
                .tracks
                .iter()
                .filter_map(|&number| resolver.catalog.lookup(&backup.tracks[number]).map(|(id, _)| id))
                .collect();
            transaction
                .execute(
                    "INSERT INTO playlist_versions(playlist_id, name, track_ids, saved_at)
                     VALUES (?1, ?2, ?3, COALESCE(NULLIF(?4, ''), CURRENT_TIMESTAMP))",
                    params![id, version.name, serde_json::to_string(&version_ids).unwrap_or_else(|_| "[]".into()), version.saved_at],
                )
                .map_err(failed)?;
        }
        existing.push(Existing { id, name, created_at: playlist.created_at.clone(), updated_at: playlist.updated_at.clone(), ids });
        report.playlists_created += 1;
    }

    // （曲の ID, 時刻）ごとの、（復元を始める前からある件数, バックアップで数えた件数）
    let mut seen: HashMap<(String, String), (usize, usize)> = HashMap::new();
    for entry in &backup.history {
        let Some(track_id) = resolver.resolve(&backup.tracks[entry.track]) else {
            report.history_unmatched += 1;
            continue;
        };
        // 同じ曲・同じ時刻の記録は、件数で数える。既にある件数まで（前に戻した分や、元からある分）は足さず、
        // それより多い分だけを足す。同じ時刻に複数の記録があっても、件数どおりに戻り、何度戻しても増えない
        if !entry.played_at.is_empty() {
            let counts = seen.entry((track_id.clone(), entry.played_at.clone())).or_insert((0, 0));
            if counts.1 == 0 {
                counts.0 = transaction
                    .query_row(
                        "SELECT COUNT(*) FROM playback_history WHERE track_id = ?1 AND played_at = ?2",
                        params![track_id, entry.played_at],
                        |row| row.get::<_, i64>(0),
                    )
                    .map_err(failed)? as usize;
            }
            counts.1 += 1;
            if counts.1 <= counts.0 {
                report.history_skipped += 1;
                continue;
            }
        }
        transaction
            .execute(
                "INSERT INTO playback_history(track_id, played_at) VALUES (?1, COALESCE(NULLIF(?2, ''), CURRENT_TIMESTAMP))",
                params![track_id, entry.played_at],
            )
            .map_err(failed)?;
        report.history_added += 1;
    }

    if !dry_run {
        transaction.commit().map_err(failed)?;
    }
    report.matched_by_hash = resolver.matched_by_hash;
    report.matched_by_info = resolver.matched_by_info;
    report.unmatched_total = resolver.unmatched_total;
    report.unmatched = resolver.unmatched;
    Ok(report)
}

// ---- 自動バックアップ ----

/// バックアップを置くフォルダ（DB と同じ場所の backups）
pub fn backups_dir(database_path: &Path) -> PathBuf {
    database_path.parent().unwrap_or_else(|| Path::new("")).join("backups")
}

fn valid_file_name(name: &str) -> bool {
    name.starts_with(FILE_PREFIX)
        && name.ends_with(".json")
        && name.len() <= 64
        && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'.')
        && !name.contains("..")
}

#[derive(Serialize, Debug, PartialEq)]
pub struct BackupFile {
    pub name: String,
    pub size_bytes: u64,
}

/// 置いてあるバックアップ（新しいものから）
pub fn list_files(dir: &Path) -> Vec<BackupFile> {
    let Ok(entries) = std::fs::read_dir(dir) else { return Vec::new() };
    let mut files: Vec<BackupFile> = entries
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let name = entry.file_name().to_str()?.to_owned();
            let metadata = entry.metadata().ok()?;
            (valid_file_name(&name) && metadata.is_file()).then_some(BackupFile { name, size_bytes: metadata.len() })
        })
        .collect();
    files.sort_by(|a, b| b.name.cmp(&a.name));
    files
}

fn stamp(connection: &Connection) -> Result<String, ApiError> {
    connection.query_row("SELECT strftime('%Y%m%d-%H%M%S', 'now')", [], |row| row.get(0)).map_err(failed)
}

/// 今日（UTC）のバックアップがまだなら、書き出して、古いものを消す。書き出したときだけファイル名を返す。
/// 中身が空のバックアップは作らない（DB が空になったときに、良い控えが押し出されるのを防ぐ）。
pub fn write_daily(database_path: &Path, dir: &Path, keep: usize) -> Result<Option<Written>, ApiError> {
    let mut connection = database::open(database_path)?;
    let stamp = stamp(&connection)?;
    let today = format!("{FILE_PREFIX}{}-", &stamp[..8]);
    if list_files(dir).iter().any(|file| file.name.starts_with(&today)) {
        return Ok(None);
    }
    let backup = export(&connection)?;
    if backup.is_empty() {
        return Ok(None);
    }
    let name = format!("{FILE_PREFIX}{stamp}.json");
    store(dir, &name, &backup)?;
    prune(dir, keep);
    // 書いたバックアップを、今のカタログに戻したらどうなるかを、実際に試す（復元の訓練）。何も書き込まない
    let warning = drill(&mut connection, &backup);
    Ok(Some(Written { name, warning }))
}

/// 自動バックアップを書き出したときの結果
#[derive(Debug, PartialEq)]
pub struct Written {
    pub name: String,
    /// 復元の訓練で、気になる点があったときの説明（無ければ、None）
    pub warning: Option<String>,
}

/// 書いたバックアップを、今のカタログに戻したと仮定して（ドライラン）、問題がないか確かめる。
/// 今のカタログの曲だけから作ったバックアップなので、ふつうは、すべての曲が見つかり、プレイリストは同じ内容になる
fn drill(connection: &mut Connection, backup: &Backup) -> Option<String> {
    match restore(connection, backup, true) {
        Err(e) => Some(format!("バックアップを戻せるか、確かめられませんでした：{}", e.message())),
        Ok(report) if report.unmatched_total > 0 => {
            Some(format!("バックアップの {} 曲が、今のカタログで見つかりません。このバックアップでは、戻せない曲があります", report.unmatched_total))
        }
        Ok(report) if report.playlists_created + report.playlists_renamed + report.playlists_completed > 0 => Some(format!(
            "{} 件のプレイリストが、バックアップから戻すと、今と同じ内容になりません（同じ内容の曲が複数あるときの選び方の違いなど）",
            report.playlists_created + report.playlists_renamed + report.playlists_completed
        )),
        Ok(_) => None,
    }
}

/// 復元の前に、今の状態を控えとして残す（復元で、同期の記録が新しい値に書き換わるため）。残すものが無ければ、何もしない
pub fn write_before_restore(database_path: &Path, dir: &Path) -> Result<Option<String>, ApiError> {
    let connection = database::open(database_path)?;
    let backup = export(&connection)?;
    if backup.is_empty() {
        return Ok(None);
    }
    let name = format!("{FILE_PREFIX}{BEFORE_RESTORE}{}.json", stamp(&connection)?);
    store(dir, &name, &backup)?;
    prune(dir, usize::MAX);
    Ok(Some(name))
}

/// 毎日のバックアップか（名前の `mujica-backup-` のあとが、日付の数字）。復元の前の控えは、数えない
fn is_daily(name: &str) -> bool {
    name.strip_prefix(FILE_PREFIX).and_then(|rest| rest.chars().next()).is_some_and(|c| c.is_ascii_digit())
}

/// 古い控えを消す。毎日のものは keep 世代、復元の前のものは 3 件を残す。バックアップの形の名前のファイルだけが対象
fn prune(dir: &Path, keep_daily: usize) {
    let files = list_files(dir);
    let (daily, safety): (Vec<_>, Vec<_>) = files.into_iter().partition(|file| is_daily(&file.name));
    for old in daily.into_iter().skip(keep_daily.max(1)).chain(safety.into_iter().skip(KEEP_BEFORE_RESTORE)) {
        let _ = std::fs::remove_file(dir.join(old.name));
    }
}

/// バックアップを、ディスクまで書き切り、読み戻して確かめてから、名前を付けて置く
fn store(dir: &Path, name: &str, backup: &Backup) -> Result<(), ApiError> {
    std::fs::create_dir_all(dir).map_err(|e| ApiError::internal(format!("バックアップのフォルダを作れません: {e}")))?;
    let temporary = dir.join(format!(".{name}.tmp"));
    let body = serde_json::to_vec(&backup).map_err(|e| ApiError::internal(format!("バックアップを作れません: {e}")))?;
    // 書き終わってから名前を付けて、書きかけのファイルが控えとして残らないようにする。
    // 名前を付ける前に、ディスクまで書き切り（fsync）、読み戻して、戻せる中身か確かめる
    let written = write_synced(&temporary, &body)
        .and_then(|_| std::fs::read(&temporary))
        .map_err(|e| ApiError::internal(format!("バックアップを書き込めません: {e}")))
        .and_then(|bytes| parse(&bytes).map(|_| ()));
    if let Err(e) = written {
        let _ = std::fs::remove_file(&temporary);
        return Err(e);
    }
    std::fs::rename(&temporary, dir.join(name)).map_err(|e| ApiError::internal(format!("バックアップを書き込めません: {e}")))?;
    // 名前の付け替えも、ディスクに残す（電源が落ちても、控えが消えないように）。できなくても、控えそのものは有効
    if let Ok(directory) = std::fs::File::open(dir) {
        let _ = directory.sync_all();
    }
    Ok(())
}

/// ファイルに書いて、ディスクまで書き切る
fn write_synced(path: &Path, body: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    let mut file = std::fs::File::create(path)?;
    file.write_all(body)?;
    file.sync_all()
}

pub fn spawn_worker(state: AppState, keep: usize) {
    let dir = backups_dir(&state.database_path);
    eprintln!("サーバーのバックアップを、1 日に 1 回、{} に残します（{} 世代）", dir.display(), keep.max(1));
    tokio::spawn(async move {
        loop {
            let path = state.database_path.clone();
            let target = dir.clone();
            match tokio::task::spawn_blocking(move || write_daily(&path, &target, keep)).await {
                Ok(Ok(Some(written))) => {
                    eprintln!("バックアップを作りました：{}", written.name);
                    if let Some(warning) = written.warning {
                        eprintln!("バックアップの確認：{warning}");
                    }
                }
                Ok(Ok(None)) => {}
                Ok(Err(e)) => eprintln!("バックアップを作れませんでした：{}", e.message()),
                Err(e) => eprintln!("バックアップが中断されました：{e}"),
            }
            tokio::time::sleep(CHECK_INTERVAL).await;
        }
    });
}

// ---- API ----

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/v1/backup", get(download))
        .route("/api/v1/backup/restore", post(upload).layer(DefaultBodyLimit::max(MAX_BYTES)))
        .route("/api/v1/backup/files", get(files))
        .route("/api/v1/backup/files/{name}", get(file))
}

fn attachment(name: &str) -> [(header::HeaderName, String); 1] {
    [(header::CONTENT_DISPOSITION, format!("attachment; filename=\"{name}\""))]
}

/// パスフレーズを渡すヘッダー。値は、パスフレーズ（UTF-8）を base64 にしたもの。
/// URL に載せるとアクセスの記録に残るので、ヘッダーで渡す。独自のヘッダーなので、ほかのサイトからは、事前確認（プリフライト）なしでは送れない
pub const PASSPHRASE_HEADER: &str = "x-mujica-passphrase";

fn passphrase(headers: &HeaderMap) -> Result<Option<String>, ApiError> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let Some(value) = headers.get(PASSPHRASE_HEADER) else { return Ok(None) };
    let invalid = || ApiError::bad_request("invalid_passphrase", "パスフレーズを読み取れません");
    let bytes = STANDARD.decode(value.as_bytes()).map_err(|_| invalid())?;
    let text = String::from_utf8(bytes).map_err(|_| invalid())?;
    // ヘッダーがあるのに空なら、「暗号化しない」ではなく、短すぎるパスフレーズとして断る（暗号化するつもりが、平文で保存される事故を防ぐ）
    if text.chars().count() > 1024 {
        return Err(invalid());
    }
    Ok(Some(text))
}

fn crypto_error(error: backup_crypto::CryptoError) -> ApiError {
    use backup_crypto::CryptoError::*;
    match error {
        Weak => ApiError::bad_request(
            "passphrase_too_short",
            format!("パスフレーズは {} 文字以上にしてください", backup_crypto::MIN_PASSPHRASE_CHARS),
        ),
        WrongOrDamaged => ApiError::bad_request("wrong_passphrase", "パスフレーズが違うか、バックアップのファイルが壊れています"),
        Unsupported(message) => ApiError::bad_request("unsupported_backup", message),
        Failed(message) => ApiError::internal(message),
    }
}

// 今のサーバーのバックアップを、ファイルとして返す（アプリが、端末に保存する）。
// パスフレーズのヘッダーがあれば、暗号化して返す（書き出した直後に、復号して元に戻ることを確かめてから返す）
async fn download(State(state): State<AppState>, headers: HeaderMap) -> Result<Response, ApiError> {
    let passphrase = passphrase(&headers)?;
    let path = state.database_path.clone();
    let (name, bytes) = tokio::task::spawn_blocking(move || {
        let connection = database::open(&path)?;
        let backup = export(&connection)?;
        let stamp = stamp(&connection)?;
        let plain = serde_json::to_vec(&backup).map_err(|e| ApiError::internal(format!("バックアップを書き出せません: {e}")))?;
        Ok::<_, ApiError>(match passphrase {
            None => (format!("{FILE_PREFIX}{stamp}.json"), plain),
            Some(passphrase) => {
                let encrypted = backup_crypto::encrypt(&plain, &passphrase, backup_crypto::KdfParams::STANDARD).map_err(crypto_error)?;
                let back = backup_crypto::decrypt(&encrypted, &passphrase).map_err(crypto_error)?;
                if back != plain {
                    return Err(ApiError::internal("暗号化したバックアップを、元に戻せませんでした"));
                }
                (format!("{FILE_PREFIX}{stamp}.encrypted.json"), encrypted)
            }
        })
    })
    .await
    .map_err(|e| ApiError::internal(format!("バックアップが中断されました: {e}")))??;
    let mut response = (attachment(&name), bytes).into_response();
    response.headers_mut().insert(header::CONTENT_TYPE, "application/json".parse().unwrap());
    Ok(response)
}

#[derive(Deserialize)]
struct RestoreQuery {
    /// true なら、何も書き込まず、戻したときの結果だけを返す
    #[serde(default)]
    dry_run: bool,
}

// バックアップのファイルを受け取って、戻す
async fn upload(
    State(state): State<AppState>,
    Query(query): Query<RestoreQuery>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Json<Report>, ApiError> {
    // 本文の種類が JSON のものだけ受け付ける。text/plain などは、ブラウザーが事前確認（プリフライト）なしで、
    // ほかのサイトから送れてしまう。JSON を要求すれば、事前確認が要るので、ほかのサイトからは書き込めない
    let is_json = headers
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| value.trim().to_ascii_lowercase().starts_with("application/json"));
    if !is_json {
        return Err(ApiError::new(
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "unsupported_media_type",
            "バックアップは、Content-Type: application/json で送ってください",
        ));
    }
    let passphrase = passphrase(&headers)?;
    let path = state.database_path.clone();
    let report = tokio::task::spawn_blocking(move || {
        // 暗号化されたバックアップは、パスフレーズで復号してから読む。パスフレーズが違えば、何も書き込まずに断る
        let backup = if backup_crypto::is_encrypted(&body) {
            let Some(passphrase) = passphrase else {
                return Err(ApiError::bad_request("passphrase_required", "暗号化されたバックアップです。パスフレーズを入力してください"));
            };
            parse(&backup_crypto::decrypt(&body, &passphrase).map_err(crypto_error)?)?
        } else {
            parse(&body)?
        };
        // 書き込む復元の前には、今の状態を控えとして残す（残せなければ、復元しない）
        let safety_copy = if query.dry_run { None } else { write_before_restore(&path, &backups_dir(&path))? };
        let mut connection = database::open(&path)?;
        let mut report = restore(&mut connection, &backup, query.dry_run)?;
        report.safety_copy = safety_copy;
        Ok::<_, ApiError>(report)
    })
    .await
    .map_err(|e| ApiError::internal(format!("復元が中断されました: {e}")))??;
    Ok(Json(report))
}

// サーバー機に残してある、毎日のバックアップの一覧
async fn files(State(state): State<AppState>) -> Json<Vec<BackupFile>> {
    Json(list_files(&backups_dir(&state.database_path)))
}

async fn file(State(state): State<AppState>, AxumPath(name): AxumPath<String>) -> Result<Response, ApiError> {
    if !valid_file_name(&name) {
        return Err(ApiError::bad_request("invalid_backup_name", "バックアップのファイル名が正しくありません"));
    }
    let bytes = tokio::fs::read(backups_dir(&state.database_path).join(&name))
        .await
        .map_err(|_| ApiError::not_found("バックアップが見つかりません"))?;
    let mut response = (attachment(&name), bytes).into_response();
    response.headers_mut().insert(header::CONTENT_TYPE, "application/json".parse().unwrap());
    Ok(response)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    struct Setup {
        _dir: tempfile::TempDir,
        path: PathBuf,
        connection: Connection,
    }

    fn setup() -> Setup {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("catalog.sqlite");
        database::initialize(&path).unwrap();
        let connection = database::open(&path).unwrap();
        Setup { _dir: dir, path, connection }
    }

    fn track(c: &Connection, id: &str, path: &str, hash: Option<&str>, title: &str, duration_ms: i64) {
        c.execute(
            "INSERT INTO tracks(id, source_path, title, artist, album, duration_ms, format, file_size, content_hash)
             VALUES (?1, ?2, ?3, 'Band', 'Album', ?4, 'Flac', 1, ?5)",
            params![id, path, title, duration_ms, hash],
        )
        .unwrap();
    }

    fn playlist(c: &Connection, name: &str, ids: &[&str]) {
        let id = format!("pl-{name}");
        c.execute(
            "INSERT INTO playlists(id, name, sort_order) VALUES (?1, ?2, COALESCE((SELECT MAX(sort_order) FROM playlists), -1) + 1)",
            params![id, name],
        )
        .unwrap();
        for (position, track_id) in ids.iter().enumerate() {
            c.execute("INSERT INTO playlist_entries(playlist_id, position, track_id) VALUES (?1, ?2, ?3)", params![id, position as i64, track_id]).unwrap();
        }
    }

    fn entries(c: &Connection, name: &str) -> Vec<String> {
        c.prepare(
            "SELECT e.track_id FROM playlist_entries e JOIN playlists p ON p.id = e.playlist_id WHERE p.name = ?1 ORDER BY e.position",
        )
        .unwrap()
        .query_map([name], |row| row.get(0))
        .unwrap()
        .collect::<rusqlite::Result<_>>()
        .unwrap()
    }

    fn count(c: &Connection, sql: &str) -> i64 {
        c.query_row(sql, [], |row| row.get(0)).unwrap()
    }

    /// 元のサーバー。曲はフォルダを分けて置いてあり、プレイリスト・履歴・同期の記録がある
    fn original() -> Setup {
        let s = setup();
        let c = &s.connection;
        track(c, "a", "Rock/Band/01.flac", Some("ha"), "Intro", 180_000);
        track(c, "b", "Rock/Band/02.flac", Some("hb"), "Verse", 200_000);
        track(c, "c", "Jazz/03.flac", Some("hc"), "Coda", 240_000);
        playlist(c, "ドライブ", &["b", "a", "c", "a"]);
        playlist(c, "作業用", &["c"]);
        c.execute(
            "INSERT INTO playlist_versions(playlist_id, name, track_ids, saved_at) VALUES ('pl-ドライブ', 'ドライブ', '[\"a\",\"b\"]', '2026-01-02 03:04:05')",
            [],
        )
        .unwrap();
        c.execute("INSERT INTO playback_history(track_id, played_at) VALUES ('a', '2026-01-01 10:00:00'), ('b', '2026-01-01 11:00:00')", []).unwrap();
        let mut c = database::open(&s.path).unwrap();
        listening_sync::restore_records(
            &mut c,
            vec![
                Record { kind: "like".into(), key: "hash:ha".into(), value: Some(json!({"id": "a", "contentHash": "ha", "title": "Intro"})), at: 100 },
                Record { kind: "star".into(), key: "hash:hb".into(), value: None, at: 200 },
            ],
        )
        .unwrap();
        s
    }

    fn exported(s: &Setup) -> Vec<u8> {
        serde_json::to_vec(&export(&s.connection).unwrap()).unwrap()
    }

    #[test]
    fn フォルダ構成が変わり_曲の_id_が変わっても_指紋で戻る() {
        let source = original();
        let bytes = exported(&source);

        // 最悪の場合：音声を全部ルート直下に置き直し、取り込み直したので、ID もパスも別になっている
        let mut target = setup();
        track(&target.connection, "n3", "03.flac", Some("hc"), "Coda", 240_000);
        track(&target.connection, "n1", "01.flac", Some("ha"), "Intro", 180_000);
        track(&target.connection, "n2", "02.flac", Some("hb"), "Verse", 200_000);

        let report = restore(&mut target.connection, &parse(&bytes).unwrap(), false).unwrap();

        assert_eq!(entries(&target.connection, "ドライブ"), vec!["n2", "n1", "n3", "n1"]);
        assert_eq!(entries(&target.connection, "作業用"), vec!["n3"]);
        assert_eq!(report.playlists_created, 2);
        assert_eq!((report.matched_by_hash, report.matched_by_info, report.unmatched_total), (3, 0, 0));
        assert_eq!(report.history_added, 2);
        assert_eq!(count(&target.connection, "SELECT COUNT(*) FROM playback_history WHERE track_id = 'n1' AND played_at = '2026-01-01 10:00:00'"), 1);
        // プレイリストの順番と、古い版（新しい ID に直されている）も戻る
        let order: Vec<String> = target
            .connection
            .prepare("SELECT name FROM playlists ORDER BY sort_order")
            .unwrap()
            .query_map([], |row| row.get(0))
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap();
        assert_eq!(order, vec!["ドライブ", "作業用"]);
        let version: String = target.connection.query_row("SELECT track_ids FROM playlist_versions", [], |row| row.get(0)).unwrap();
        assert_eq!(version, r#"["n1","n2"]"#);
        // 同期の記録（お気に入りと、外したスター）も戻り、通し番号が付く
        let records = listening_sync::all_records(&target.connection).unwrap();
        assert_eq!(records.len(), 2);
        assert!(records.iter().any(|r| r.kind == "like" && r.key == "hash:ha" && r.value.is_some()));
        assert!(records.iter().any(|r| r.kind == "star" && r.key == "hash:hb" && r.value.is_none()));
    }

    #[test]
    fn 確かめるだけの_dry_run_では何も書き込まない() {
        let bytes = exported(&original());
        let mut target = setup();
        track(&target.connection, "n1", "01.flac", Some("ha"), "Intro", 180_000);
        let report = restore(&mut target.connection, &parse(&bytes).unwrap(), true).unwrap();
        assert!(report.dry_run);
        assert_eq!(report.playlists_created, 2);
        assert_eq!(report.unmatched_total, 2);
        assert_eq!(count(&target.connection, "SELECT COUNT(*) FROM playlists"), 0);
        assert_eq!(count(&target.connection, "SELECT COUNT(*) FROM playback_history"), 0);
        assert_eq!(listening_sync::all_records(&target.connection).unwrap().len(), 0);
    }

    #[test]
    fn 見つからない曲は報告し_ほかは戻す() {
        let bytes = exported(&original());
        let mut target = setup();
        track(&target.connection, "n1", "01.flac", Some("ha"), "Intro", 180_000);
        let report = restore(&mut target.connection, &parse(&bytes).unwrap(), false).unwrap();
        assert_eq!(entries(&target.connection, "ドライブ"), vec!["n1", "n1"]);
        assert_eq!(report.unmatched_total, 2);
        assert_eq!(report.playlist_tracks_missing, 2 + 1); // ドライブの b と c、作業用の c
        assert_eq!(report.history_added, 1);
        assert_eq!(report.history_unmatched, 1);
        assert!(report.unmatched.iter().any(|t| t.title == "Verse" && t.path == "Rock/Band/02.flac"));
    }

    #[test]
    fn 同じ内容のファイルが複数あるときは_同じパスを優先し_なければファイルのある曲() {
        let bytes = exported(&original());
        let mut target = setup();
        // a と同じ内容が 3 か所。ID の順では、最初のものが参照切れ
        track(&target.connection, "d1", "Old/01.flac", Some("ha"), "Intro", 180_000);
        target.connection.execute("UPDATE tracks SET source_missing = 1 WHERE id = 'd1'", []).unwrap();
        track(&target.connection, "d2", "Copy/01.flac", Some("ha"), "Intro", 180_000);
        track(&target.connection, "d3", "Rock/Band/01.flac", Some("ha"), "Intro", 180_000);
        restore(&mut target.connection, &parse(&bytes).unwrap(), false).unwrap();
        assert!(entries(&target.connection, "ドライブ").iter().all(|id| id == "d3"));

        let mut other = setup();
        track(&other.connection, "d1", "Old/01.flac", Some("ha"), "Intro", 180_000);
        other.connection.execute("UPDATE tracks SET source_missing = 1 WHERE id = 'd1'", []).unwrap();
        track(&other.connection, "d2", "Copy/01.flac", Some("ha"), "Intro", 180_000);
        restore(&mut other.connection, &parse(&bytes).unwrap(), false).unwrap();
        assert!(entries(&other.connection, "ドライブ").iter().all(|id| id == "d2"));
    }

    #[test]
    fn ファイルの中身が変わって指紋が違う曲は_曲の情報と長さで探す() {
        let bytes = exported(&original());
        let mut target = setup();
        // a は、タグを書き換えたので指紋が違う（長さは 0.4 秒の違い）。長さが大きく違う曲は、同じ曲とみなさない
        track(&target.connection, "n1", "01.flac", Some("changed"), "intro", 180_400);
        track(&target.connection, "x1", "other.flac", Some("zzz"), "Verse", 260_000);
        let report = restore(&mut target.connection, &parse(&bytes).unwrap(), false).unwrap();
        assert_eq!(report.matched_by_info, 1);
        assert_eq!(report.matched_by_hash, 0);
        assert_eq!(entries(&target.connection, "ドライブ"), vec!["n1", "n1"]);
        assert!(report.unmatched.iter().any(|t| t.title == "Verse"));
    }

    #[test]
    fn 何度戻しても重ならず_同名で内容が違うときは別の名前で作る() {
        let bytes = exported(&original());
        let mut target = setup();
        track(&target.connection, "n1", "01.flac", Some("ha"), "Intro", 180_000);
        track(&target.connection, "n2", "02.flac", Some("hb"), "Verse", 200_000);
        track(&target.connection, "n3", "03.flac", Some("hc"), "Coda", 240_000);
        playlist(&target.connection, "作業用", &["n1"]); // 同じ名前で、中身が違う
        let first = restore(&mut target.connection, &parse(&bytes).unwrap(), false).unwrap();
        assert_eq!((first.playlists_created, first.playlists_renamed), (2, 1));
        assert_eq!(entries(&target.connection, "作業用"), vec!["n1"]); // 今あるものは変えない
        assert_eq!(entries(&target.connection, "作業用（復元）"), vec!["n3"]);

        let second = restore(&mut target.connection, &parse(&bytes).unwrap(), false).unwrap();
        assert_eq!(second.playlists_created, 0);
        assert_eq!(second.playlists_skipped, 2);
        assert_eq!((second.history_added, second.history_skipped), (0, 2));
        assert_eq!(count(&target.connection, "SELECT COUNT(*) FROM playlists"), 3);
        assert_eq!(count(&target.connection, "SELECT COUNT(*) FROM playback_history"), 2);
    }

    #[test]
    fn 形式が違うファイルは断る() {
        assert_eq!(parse(b"not json").unwrap_err().code(), "invalid_backup");
        assert_eq!(parse(br#"{"format":"other","version":1,"created_at_ms":0,"playlists":[]}"#).unwrap_err().code(), "invalid_backup");
        assert_eq!(
            parse(br#"{"format":"mujica-server","version":99,"created_at_ms":0,"playlists":[]}"#).unwrap_err().code(),
            "unsupported_backup_version"
        );
    }

    #[test]
    fn 毎日のバックアップは_1_日に_1_回で_空のものは作らず_古い世代を消す() {
        let s = original();
        let dir = s._dir.path().join("backups");
        // 空の DB では作らない
        let empty = setup();
        assert_eq!(write_daily(&empty.path, &empty._dir.path().join("backups"), 7).unwrap(), None);
        assert!(list_files(&empty._dir.path().join("backups")).is_empty());

        let written = write_daily(&s.path, &dir, 7).unwrap().expect("書き出す");
        assert_eq!(written.warning, None, "いまのカタログに戻したときに、問題がないこと");
        let name = written.name;
        assert!(valid_file_name(&name));
        assert_eq!(write_daily(&s.path, &dir, 7).unwrap(), None, "同じ日には、もう作らない");
        assert!(!std::fs::read_dir(&dir).unwrap().any(|e| e.unwrap().file_name().to_string_lossy().ends_with(".tmp")));
        parse(&std::fs::read(dir.join(&name)).unwrap()).unwrap();

        // 古い日付のものを足して、2 世代だけ残す
        for old in ["mujica-backup-20200101-000000.json", "mujica-backup-20200102-000000.json"] {
            std::fs::write(dir.join(old), "{}").unwrap();
        }
        std::fs::write(dir.join("memo.txt"), "関係ないファイル").unwrap();
        std::fs::remove_file(dir.join(&name)).unwrap();
        let again = write_daily(&s.path, &dir, 2).unwrap().expect("今日の分を書き出す").name;
        let names: Vec<String> = list_files(&dir).into_iter().map(|f| f.name).collect();
        assert_eq!(names, vec![again, "mujica-backup-20200102-000000.json".to_owned()]);
        assert!(dir.join("memo.txt").exists(), "バックアップではないファイルは消さない");
    }

    #[test]
    fn 形が正しくない同期の記録があれば_何も書き込まずに断る() {
        let mut backup: Backup = parse(&exported(&original())).unwrap();
        backup.listening.push(Record { kind: "bogus".into(), key: "x".into(), value: None, at: 1 });
        let mut target = setup();
        track(&target.connection, "n1", "01.flac", Some("ha"), "Intro", 180_000);
        for dry_run in [true, false] {
            assert_eq!(restore(&mut target.connection, &backup, dry_run).unwrap_err().code(), "invalid_record");
        }
        // 半分だけ戻った状態にならない
        assert_eq!(count(&target.connection, "SELECT COUNT(*) FROM playlists"), 0);
        assert_eq!(count(&target.connection, "SELECT COUNT(*) FROM playback_history"), 0);
        assert_eq!(listening_sync::all_records(&target.connection).unwrap().len(), 0);
    }

    #[tokio::test]
    async fn 復元は_本文の種類が_json_のものだけ受け付ける() {
        let source = original();
        let body = String::from_utf8(exported(&source)).unwrap();
        let target = setup();
        track(&target.connection, "n1", "01.flac", Some("ha"), "Intro", 180_000);
        let state = AppState {
            database_path: std::sync::Arc::new(target.path.clone()),
            music: std::sync::Arc::new(crate::music::MusicDir::open(&std::env::temp_dir()).unwrap()),
        };
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let server = tokio::spawn(async move { axum::serve(listener, crate::api::router(state)).await.unwrap() });
        let client = reqwest::Client::new();
        let url = format!("http://{address}/api/v1/backup/restore");

        // ほかのサイトが、事前確認なしで送れる種類は、断る。何も書き込まれない
        for kind in ["text/plain", "application/x-www-form-urlencoded", "multipart/form-data; boundary=x"] {
            let response = client.post(&url).header("content-type", kind).body(body.clone()).send().await.unwrap();
            assert_eq!(response.status(), StatusCode::UNSUPPORTED_MEDIA_TYPE, "{kind}");
        }
        let missing = client.post(&url).body(body.clone()).send().await.unwrap();
        assert_eq!(missing.status(), StatusCode::UNSUPPORTED_MEDIA_TYPE);
        assert_eq!(count(&target.connection, "SELECT COUNT(*) FROM playlists"), 0);

        // JSON なら受け付ける（大文字・charset 付きでも）。確認だけなら、書き込まない
        let dry = client
            .post(format!("{url}?dry_run=true"))
            .header("content-type", "Application/JSON; charset=utf-8")
            .body(body.clone())
            .send()
            .await
            .unwrap();
        assert_eq!(dry.status(), StatusCode::OK);
        assert_eq!(count(&target.connection, "SELECT COUNT(*) FROM playlists"), 0);
        let real = client.post(&url).header("content-type", "application/json").body(body).send().await.unwrap();
        assert_eq!(real.status(), StatusCode::OK);
        assert_eq!(count(&target.connection, "SELECT COUNT(*) FROM playlists"), 2);

        // 書き出しと一覧は、そのまま読める
        assert_eq!(client.get(format!("http://{address}/api/v1/backup")).send().await.unwrap().status(), StatusCode::OK);
        assert_eq!(client.get(format!("http://{address}/api/v1/backup/files/..%2Fx.json")).send().await.unwrap().status(), StatusCode::BAD_REQUEST);
        server.abort();
    }

    #[tokio::test]
    async fn 暗号化して書き出し_パスフレーズで戻せる_違えば何も書き込まれない() {
        use base64::{engine::general_purpose::STANDARD, Engine};
        let source = original();
        let target = setup();
        track(&target.connection, "n1", "01.flac", Some("ha"), "Intro", 180_000);
        track(&target.connection, "n2", "02.flac", Some("hb"), "Verse", 200_000);
        track(&target.connection, "n3", "03.flac", Some("hc"), "Coda", 240_000);
        let serve = |path: PathBuf| async move {
            let state = AppState {
                database_path: std::sync::Arc::new(path),
                music: std::sync::Arc::new(crate::music::MusicDir::open(&std::env::temp_dir()).unwrap()),
            };
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let address = listener.local_addr().unwrap();
            (address, tokio::spawn(async move { axum::serve(listener, crate::api::router(state)).await.unwrap() }))
        };
        let (from, server_a) = serve(source.path.clone()).await;
        let (to, server_b) = serve(target.path.clone()).await;
        let client = reqwest::Client::new();
        let pass = |text: &str| STANDARD.encode(text.as_bytes());

        // 暗号化して書き出す。中身（曲名・プレイリスト名）は、ファイルの中に見えない
        let response = client.get(format!("http://{from}/api/v1/backup")).header(PASSPHRASE_HEADER, pass("ながいぱすふれーず")).send().await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let disposition = response.headers()[header::CONTENT_DISPOSITION].to_str().unwrap().to_owned();
        assert!(disposition.contains(".encrypted.json"), "{disposition}");
        let encrypted = response.bytes().await.unwrap();
        assert!(backup_crypto::is_encrypted(&encrypted));
        let shown = String::from_utf8_lossy(&encrypted);
        assert!(!shown.contains("ドライブ") && !shown.contains("Intro"));

        // 短い・空のパスフレーズでは、平文にせず、断る
        for bad in ["short", ""] {
            let refused = client.get(format!("http://{from}/api/v1/backup")).header(PASSPHRASE_HEADER, pass(bad)).send().await.unwrap();
            assert_eq!(refused.status(), StatusCode::BAD_REQUEST, "{bad:?}");
        }
        // 読み取れないヘッダーも断る
        let broken = client.get(format!("http://{from}/api/v1/backup")).header(PASSPHRASE_HEADER, "***").send().await.unwrap();
        assert_eq!(broken.status(), StatusCode::BAD_REQUEST);

        let restore = |query: &'static str, pass_header: Option<String>| {
            let client = client.clone();
            let body = encrypted.clone();
            async move {
                let mut request = client.post(format!("http://{to}/api/v1/backup/restore{query}")).header("content-type", "application/json").body(body);
                if let Some(value) = pass_header {
                    request = request.header(PASSPHRASE_HEADER, value);
                }
                request.send().await.unwrap()
            }
        };
        // パスフレーズが無い・違うときは、何も書き込まれない（復元前の控えも作らない）
        let none = restore("", None).await;
        assert_eq!(none.status(), StatusCode::BAD_REQUEST);
        assert!(none.text().await.unwrap().contains("passphrase_required"));
        let wrong = restore("", Some(pass("ちがうぱすふれーず"))).await;
        assert_eq!(wrong.status(), StatusCode::BAD_REQUEST);
        assert!(wrong.text().await.unwrap().contains("wrong_passphrase"));
        assert_eq!(count(&target.connection, "SELECT COUNT(*) FROM playlists"), 0);
        assert!(list_files(&backups_dir(&target.path)).is_empty(), "断った復元は、控えも作らない");

        // 正しいパスフレーズなら、確認も、復元もできる
        let dry = restore("?dry_run=true", Some(pass("ながいぱすふれーず"))).await;
        assert_eq!(dry.status(), StatusCode::OK);
        assert_eq!(count(&target.connection, "SELECT COUNT(*) FROM playlists"), 0);
        let real = restore("", Some(pass("ながいぱすふれーず"))).await;
        assert_eq!(real.status(), StatusCode::OK);
        assert_eq!(count(&target.connection, "SELECT COUNT(*) FROM playlists"), 2);
        assert_eq!(entries(&target.connection, "ドライブ"), ["n2", "n1", "n3", "n1"]);

        // 暗号化していないバックアップは、パスフレーズ無しで、今までどおり戻せる
        let plain = client.get(format!("http://{from}/api/v1/backup")).send().await.unwrap();
        assert!(!backup_crypto::is_encrypted(&plain.bytes().await.unwrap()));
        server_a.abort();
        server_b.abort();
    }

    #[test]
    fn 曲の情報は_表に_1_度だけ書き_履歴が増えても大きくならない() {
        let s = original();
        for _ in 0..1000 {
            s.connection.execute("INSERT INTO playback_history(track_id, played_at) VALUES ('a', '2026-02-01 00:00:00')", []).unwrap();
        }
        let backup = export(&s.connection).unwrap();
        assert_eq!(backup.tracks.len(), 3, "使われている曲だけが、1 度ずつ入る");
        assert_eq!(backup.history.len(), 1002);
        // 履歴 1 件あたりは、曲の情報を持たず、番号だけ（曲の情報を毎回書いていた形の、数分の 1）
        let per_entry = serde_json::to_vec(&backup.history).unwrap().len() / backup.history.len();
        assert!(per_entry < 80, "{per_entry} バイト");
        parse(&serde_json::to_vec(&backup).unwrap()).unwrap();
    }

    #[test]
    fn 表の範囲の外を指す曲の番号は断る() {
        let mut value: serde_json::Value = serde_json::from_slice(&exported(&original())).unwrap();
        value["history"][0]["track"] = json!(99);
        assert_eq!(parse(&serde_json::to_vec(&value).unwrap()).unwrap_err().code(), "invalid_backup");
        let mut value: serde_json::Value = serde_json::from_slice(&exported(&original())).unwrap();
        value["playlists"][0]["tracks"][0] = json!(99);
        assert_eq!(parse(&serde_json::to_vec(&value).unwrap()).unwrap_err().code(), "invalid_backup");
    }

    #[test]
    fn 見つからなかった曲があとから取り込まれたら_次の復元で補い_途中で変えたものは別の名前にする() {
        let bytes = exported(&original());
        let mut target = setup();
        track(&target.connection, "n1", "01.flac", Some("ha"), "Intro", 180_000); // 最初は 1 曲だけ
        let first = restore(&mut target.connection, &parse(&bytes).unwrap(), false).unwrap();
        assert_eq!((first.playlists_created, first.playlists_completed), (2, 0));
        assert_eq!(entries(&target.connection, "ドライブ"), vec!["n1", "n1"]);
        assert_eq!(entries(&target.connection, "作業用"), Vec::<String>::new());

        // 残りの曲を取り込んでから、もう一度戻す。別の名前は増えず、足りなかった分が補われる
        track(&target.connection, "n2", "02.flac", Some("hb"), "Verse", 200_000);
        track(&target.connection, "n3", "03.flac", Some("hc"), "Coda", 240_000);
        let dry = restore(&mut target.connection, &parse(&bytes).unwrap(), true).unwrap();
        assert_eq!(dry.playlists_completed, 2, "確認だけでも、補えることが分かる");
        assert_eq!(entries(&target.connection, "ドライブ"), vec!["n1", "n1"], "確認だけでは書き込まない");
        let second = restore(&mut target.connection, &parse(&bytes).unwrap(), false).unwrap();
        assert_eq!((second.playlists_created, second.playlists_completed, second.playlists_renamed), (0, 2, 0));
        assert_eq!(entries(&target.connection, "ドライブ"), vec!["n2", "n1", "n3", "n1"]);
        assert_eq!(entries(&target.connection, "作業用"), vec!["n3"]);
        assert_eq!(count(&target.connection, "SELECT COUNT(*) FROM playlists"), 2);
        let third = restore(&mut target.connection, &parse(&bytes).unwrap(), false).unwrap();
        assert_eq!((third.playlists_created, third.playlists_completed, third.playlists_skipped), (0, 0, 2));

        // 戻したあとに、利用者が曲順を変えたプレイリストは、書き換えない（変えたものを、元に戻さない）
        target.connection.execute("DELETE FROM playlist_entries WHERE playlist_id IN (SELECT id FROM playlists WHERE name = '作業用')", []).unwrap();
        target.connection.execute("UPDATE playlists SET updated_at = '2030-01-01 00:00:00' WHERE name = '作業用'", []).unwrap();
        let fourth = restore(&mut target.connection, &parse(&bytes).unwrap(), false).unwrap();
        assert_eq!((fourth.playlists_completed, fourth.playlists_renamed), (0, 1));
        assert_eq!(entries(&target.connection, "作業用"), Vec::<String>::new());
        assert_eq!(entries(&target.connection, "作業用（復元）"), vec!["n3"]);
    }

    #[test]
    fn 復元の前の控えは_毎日のバックアップの世代を押し出さない() {
        let s = original();
        let dir = s._dir.path().join("backups");
        // 空の DB では、残すものが無い
        let empty = setup();
        assert_eq!(write_before_restore(&empty.path, &empty._dir.path().join("b")).unwrap(), None);

        for day in ["20200101", "20200102"] {
            std::fs::create_dir_all(&dir).unwrap();
            std::fs::write(dir.join(format!("mujica-backup-{day}-000000.json")), "{}").unwrap();
        }
        let name = write_before_restore(&s.path, &dir).unwrap().expect("残す");
        assert!(name.starts_with("mujica-backup-before-restore-") && valid_file_name(&name), "{name}");
        parse(&std::fs::read(dir.join(&name)).unwrap()).unwrap();
        assert!(!is_daily(&name));
        for number in 1..=5 {
            std::fs::write(dir.join(format!("mujica-backup-before-restore-2020010{number}-000000.json")), "{}").unwrap();
        }
        prune(&dir, 2);
        let names: Vec<String> = list_files(&dir).into_iter().map(|f| f.name).collect();
        assert_eq!(names.iter().filter(|n| is_daily(n)).count(), 2, "毎日のものは、そのまま残る");
        assert_eq!(names.iter().filter(|n| !is_daily(n)).count(), KEEP_BEFORE_RESTORE);
        // 復元の前の控えがあっても、今日の毎日のバックアップは、ふつうに作られる
        assert!(write_daily(&s.path, &dir, 7).unwrap().is_some());
    }

    #[test]
    fn 復元の訓練は_戻せない曲があれば知らせる() {
        let mut s = original();
        let mut backup = export(&s.connection).unwrap();
        assert_eq!(drill(&mut s.connection, &backup), None);
        backup.tracks.push(TrackRef { content_hash: Some("ghost".into()), path: "gone.flac".into(), title: Some("Gone".into()), artist: None, album: None, duration_ms: None });
        backup.history.push(BackupHistory { track: backup.tracks.len() - 1, played_at: "2026-03-01 00:00:00".into() });
        let warning = drill(&mut s.connection, &backup).expect("知らせる");
        assert!(warning.contains("1 曲"), "{warning}");
        // 訓練は、何も書き込まない
        assert_eq!(count(&s.connection, "SELECT COUNT(*) FROM playback_history"), 2);
    }

    #[test]
    fn 同じ曲を同じ時刻に複数回聴いた記録は_件数どおりに戻り_何度戻しても増えない() {
        let s = setup();
        track(&s.connection, "a", "a.flac", Some("ha"), "Intro", 1000);
        for _ in 0..3 {
            s.connection.execute("INSERT INTO playback_history(track_id, played_at) VALUES ('a', '2026-01-01 10:00:00')", []).unwrap();
        }
        let bytes = exported(&s);
        let mut target = setup();
        track(&target.connection, "n", "n.flac", Some("ha"), "Intro", 1000);
        let first = restore(&mut target.connection, &parse(&bytes).unwrap(), false).unwrap();
        assert_eq!((first.history_added, first.history_skipped), (3, 0));
        let second = restore(&mut target.connection, &parse(&bytes).unwrap(), false).unwrap();
        assert_eq!((second.history_added, second.history_skipped), (0, 3));
        assert_eq!(count(&target.connection, "SELECT COUNT(*) FROM playback_history"), 3);
        // 元から 1 件ある場所に、バックアップの 3 件を戻すと、足りない 2 件だけ足される
        let mut partial = setup();
        track(&partial.connection, "n", "n.flac", Some("ha"), "Intro", 1000);
        partial.connection.execute("INSERT INTO playback_history(track_id, played_at) VALUES ('n', '2026-01-01 10:00:00')", []).unwrap();
        let report = restore(&mut partial.connection, &parse(&bytes).unwrap(), false).unwrap();
        assert_eq!((report.history_added, report.history_skipped), (2, 1));
    }

    #[test]
    fn ファイル名は_バックアップの形のものだけ受け付ける() {
        assert!(valid_file_name("mujica-backup-20261209-103000.json"));
        for bad in ["../etc/passwd", "mujica-backup-../x.json", "mujica-backup-1/2.json", "other.json", "mujica-backup-1.txt", ""] {
            assert!(!valid_file_name(bad), "{bad}");
        }
    }
}
