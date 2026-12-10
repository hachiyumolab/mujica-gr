//! 音楽フォルダ（サーバー機のフォルダ）の読み書き。
//!
//! 曲の置き場所は、サーバーが直接読む 1 つのフォルダ（`MUJICA_MUSIC_DIR`）。カタログの `source_path` は、
//! このフォルダからの相対パス（`/` 区切り）。
//!
//! - フォルダの外は、読めない・書けない（`..` や、外を指すシンボリックリンクを通っても出られない）。
//! - 名前が「.」で始まる項目（隠しファイル・保存の途中の一時ファイル・macOS が作る `._` ファイルなど）は、
//!   一覧・走査・検索に出さない。
//! - シンボリックリンクは、フォルダの中を指すものだけ、リンク先の情報で扱う。リンクのフォルダの中へは入らない（循環を防ぐ）。
//! - この中の関数は、ファイルシステムを直接読むので、非同期の処理からは `spawn_blocking` で呼ぶこと。

use serde::Serialize;
use std::cmp::Ordering;
use std::collections::VecDeque;
use std::fs;
use std::io::{self, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering as AtomicOrdering};
use std::time::{SystemTime, UNIX_EPOCH};

use axum::http::StatusCode;

use crate::error::ApiError;

/// 保存の途中の一時ファイルの名前の先頭（「.」で始まるので、一覧には出ない）
const TEMP_PREFIX: &str = ".mujica-upload-";
/// 「名前 (n).拡張子」を探すときの上限
const MAX_RENAME_ATTEMPTS: u32 = 1000;

#[derive(Debug)]
pub enum SourceError {
    /// 相対パスの形が正しくない（`..`・空の区切り・`\` など）
    InvalidPath,
    /// 無い（フォルダの外を指すものも、「無い」として扱う）
    NotFound,
    NotADirectory,
    NotAFile,
    /// 同じ名前のフォルダなどがあって、置けない
    NameTaken,
    Io(io::Error),
}

impl From<io::Error> for SourceError {
    fn from(error: io::Error) -> Self {
        if error.kind() == io::ErrorKind::NotFound {
            SourceError::NotFound
        } else {
            SourceError::Io(error)
        }
    }
}

impl From<SourceError> for ApiError {
    fn from(error: SourceError) -> Self {
        match error {
            SourceError::InvalidPath => ApiError::bad_request("invalid_source_path", "音楽フォルダの中の相対パスを指定してください"),
            SourceError::NotFound => ApiError::new(StatusCode::NOT_FOUND, "source_file_unavailable", "音楽フォルダにファイルがありません"),
            SourceError::NotADirectory => ApiError::bad_request("not_a_folder", "フォルダではありません"),
            SourceError::NotAFile => ApiError::bad_request("not_a_file", "ファイルではありません"),
            SourceError::NameTaken => ApiError::new(StatusCode::CONFLICT, "source_name_taken", "同じ名前のフォルダがあるため、保存できません"),
            SourceError::Io(e) if e.kind() == io::ErrorKind::PermissionDenied || e.raw_os_error() == Some(30) => ApiError::new(
                StatusCode::FORBIDDEN,
                "source_not_writable",
                "音楽フォルダを読み書きできません。フォルダの権限（読み取り専用でマウントしていないか）を確認してください",
            ),
            SourceError::Io(e) => ApiError::internal(format!("音楽フォルダを読めません: {e}")),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum EntryKind {
    File,
    Folder,
}

/// フォルダの中の 1 項目（画面の一覧に出す形）
#[derive(Clone, Debug, Serialize)]
pub struct Entry {
    pub name: String,
    pub kind: EntryKind,
    /// ファイルの大きさ（バイト）。フォルダは None
    pub size: Option<u64>,
    /// 更新日時（UNIX 時刻のミリ秒）。取れないときは None
    pub modified: Option<i64>,
}

#[derive(Debug, Serialize)]
pub struct Listing {
    pub path: String,
    pub entries: Vec<Entry>,
}

#[derive(Debug)]
pub struct TreeFile {
    /// 指定したフォルダからの相対パス
    pub path: String,
}

/// フォルダより下のファイル。`links` は、中へ入らなかったシンボリックリンクのフォルダ
#[derive(Debug)]
pub struct Tree {
    pub files: Vec<TreeFile>,
    pub links: Vec<String>,
    pub truncated: bool,
}

/// 同じ名前のファイルの場所
#[derive(Debug)]
pub struct Found {
    pub path: String,
    pub size: u64,
}

#[derive(Debug)]
pub struct Resolved {
    /// シンボリックリンクを解決した、実際の場所
    pub real: PathBuf,
    /// 正規化した相対パス（ルートは空）
    pub rel: String,
}

#[derive(Debug, Clone)]
pub struct MusicDir {
    /// 正規化した絶対パス
    root: PathBuf,
    /// アップロードした曲を振り分ける先（音楽フォルダからの相対パス。空なら直下）
    upload_dir: String,
}

/// 並び順：フォルダが先、その中は名前順（大文字・小文字を区別しない）
fn compare_entries(a: &Entry, b: &Entry) -> Ordering {
    (b.kind == EntryKind::Folder)
        .cmp(&(a.kind == EntryKind::Folder))
        .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
        .then_with(|| a.name.cmp(&b.name))
}

fn join_rel(parent: &str, name: &str) -> String {
    if parent.is_empty() {
        name.to_string()
    } else {
        format!("{parent}/{name}")
    }
}

/// 相対パスを区切りごとに分け、1 つずつ安全な名前かを確かめる
fn split_relative(rel: &str) -> Result<Vec<&str>, SourceError> {
    let trimmed = rel.trim_matches('/');
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }
    if trimmed.contains('\\') || trimmed.contains('\0') {
        return Err(SourceError::InvalidPath);
    }
    trimmed
        .split('/')
        .map(|segment| {
            // ふつうの名前 1 つだけで構成されているものだけを通す（`..`・`.`・空・ドライブ名は不可）
            let mut components = Path::new(segment).components();
            match (components.next(), components.next()) {
                (Some(Component::Normal(_)), None) => Ok(segment),
                _ => Err(SourceError::InvalidPath),
            }
        })
        .collect()
}

/// フォルダの中の 1 項目を読み取る分の結果
struct Scanned {
    entry: Entry,
    /// 中へ入ってよいか（本物のフォルダだけ）
    descend: bool,
}

fn modified_ms(meta: &fs::Metadata) -> Option<i64> {
    meta.modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_millis() as i64)
}

impl MusicDir {
    /// 音楽フォルダを開く。無い・フォルダでないときはメッセージを返す
    pub fn open(root: &Path) -> Result<Self, String> {
        let real = fs::canonicalize(root).map_err(|e| format!("音楽フォルダ {} を開けません: {e}", root.display()))?;
        if !real.is_dir() {
            return Err(format!("音楽フォルダ {} はフォルダではありません", root.display()));
        }
        Ok(Self { root: real, upload_dir: String::new() })
    }

    /// アップロードした曲を振り分ける先を指定する。曲が音楽フォルダの下の 1 つのフォルダにまとまっているときに使う
    pub fn with_upload_dir(mut self, dir: &str) -> Result<Self, String> {
        let dir = dir.trim_matches('/');
        split_relative(dir).map_err(|_| format!("アップロード先 {dir} は、音楽フォルダの中の相対パスで指定してください"))?;
        self.upload_dir = dir.to_string();
        Ok(self)
    }

    pub fn upload_dir(&self) -> &str {
        &self.upload_dir
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    /// 相対パスを、音楽フォルダの中の実際の場所にする（フォルダの外に出るものは「無い」）
    pub fn resolve(&self, rel: &str) -> Result<Resolved, SourceError> {
        let segments = split_relative(rel)?;
        let joined = segments.iter().fold(self.root.clone(), |path, segment| path.join(segment));
        let real = fs::canonicalize(&joined)?;
        if !real.starts_with(&self.root) {
            return Err(SourceError::NotFound);
        }
        Ok(Resolved { real, rel: segments.join("/") })
    }

    /// フォルダの実際の場所を返す。無いフォルダは、浅いほうから 1 階層ずつ作る。
    /// 外を指すリンクや、フォルダでないものにぶつかったときは、何も作らずにエラーを返す。
    /// 先頭が「.」の名前のフォルダは、一覧に出なくなるので作らない
    fn ensure_folder(&self, rel: &str) -> Result<PathBuf, SourceError> {
        let mut current = self.root.clone();
        for segment in split_relative(rel)? {
            let next = current.join(segment);
            match fs::symlink_metadata(&next) {
                Ok(_) => {
                    let real = fs::canonicalize(&next)?;
                    if !real.starts_with(&self.root) {
                        return Err(SourceError::NotFound);
                    }
                    if !real.is_dir() {
                        return Err(SourceError::NotADirectory);
                    }
                    current = real;
                }
                Err(e) if e.kind() == io::ErrorKind::NotFound => {
                    if segment.starts_with('.') {
                        return Err(SourceError::InvalidPath);
                    }
                    fs::create_dir(&next)?;
                    current = next;
                }
                Err(e) => return Err(e.into()),
            }
        }
        Ok(current)
    }

    /// ファイルの実際の場所（ファイルでなければエラー）
    pub fn file_path(&self, rel: &str) -> Result<PathBuf, SourceError> {
        let resolved = self.resolve(rel)?;
        if !resolved.real.is_file() {
            return Err(SourceError::NotAFile);
        }
        Ok(resolved.real)
    }

    /// 1 項目を読み取る。表示しない項目（名前が「.」で始まる・UTF-8 でない・外を指すリンク・リンク切れ）は None
    fn scan(&self, item: &fs::DirEntry) -> Result<Option<Scanned>, SourceError> {
        let Some(name) = item.file_name().to_str().map(str::to_string) else {
            return Ok(None);
        };
        if name.starts_with('.') {
            return Ok(None);
        }
        let path = item.path();
        let link_meta = match fs::symlink_metadata(&path) {
            Ok(meta) => meta,
            // 読んでいる間に消された項目は、出さないだけにする
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(e.into()),
        };
        let (meta, is_link) = if link_meta.file_type().is_symlink() {
            match fs::canonicalize(&path) {
                Ok(target) if target.starts_with(&self.root) => (fs::metadata(&target)?, true),
                // フォルダの外を指すリンクと、リンク切れは表示しない
                _ => return Ok(None),
            }
        } else {
            (link_meta, false)
        };
        let kind = if meta.is_dir() {
            EntryKind::Folder
        } else if meta.is_file() {
            EntryKind::File
        } else {
            return Ok(None); // デバイスファイルなどは扱わない
        };
        Ok(Some(Scanned {
            entry: Entry {
                name,
                kind,
                size: (kind == EntryKind::File).then(|| meta.len()),
                modified: modified_ms(&meta),
            },
            descend: kind == EntryKind::Folder && !is_link,
        }))
    }

    fn scan_dir(&self, dir: &Path) -> Result<Vec<Scanned>, SourceError> {
        let mut found = Vec::new();
        for item in fs::read_dir(dir)? {
            if let Some(scanned) = self.scan(&item?)? {
                found.push(scanned);
            }
        }
        found.sort_by(|a, b| compare_entries(&a.entry, &b.entry));
        Ok(found)
    }

    /// フォルダの中身
    pub fn list(&self, rel: &str) -> Result<Listing, SourceError> {
        let dir = self.resolve(rel)?;
        if !dir.real.is_dir() {
            return Err(SourceError::NotADirectory);
        }
        let entries = self.scan_dir(&dir.real)?.into_iter().map(|scanned| scanned.entry).collect();
        Ok(Listing { path: dir.rel, entries })
    }

    /// フォルダより下のすべてのファイル（浅いものから順）。`limit` 件を超えたら打ち切って `truncated` にする。
    /// シンボリックリンクのフォルダの中へは入らず、`links` に並べる
    pub fn tree(&self, rel: &str, limit: usize) -> Result<Tree, SourceError> {
        let base = self.resolve(rel)?;
        if !base.real.is_dir() {
            return Err(SourceError::NotADirectory);
        }
        let (mut files, mut links, mut count) = (Vec::new(), Vec::new(), 0usize);
        let mut truncated = false;
        let mut queue = VecDeque::from([(base.real.clone(), String::new())]);
        'walk: while let Some((dir, dir_rel)) = queue.pop_front() {
            for scanned in self.scan_dir(&dir)? {
                if count == limit {
                    truncated = true;
                    break 'walk;
                }
                count += 1;
                let path = join_rel(&dir_rel, &scanned.entry.name);
                match scanned.entry.kind {
                    EntryKind::Folder if scanned.descend => queue.push_back((dir.join(&scanned.entry.name), path)),
                    EntryKind::Folder => links.push(path),
                    EntryKind::File => files.push(TreeFile { path }),
                }
            }
        }
        Ok(Tree { files, links, truncated })
    }

    /// 音楽フォルダ全体から、同じ名前のファイルを探す（移動した曲の再リンクの候補）。`limit` 件を超えたら `truncated`
    pub fn find_files_named(&self, name: &str, limit: usize) -> Result<(Vec<Found>, bool), SourceError> {
        let mut hits = Vec::new();
        let mut truncated = false;
        let mut stack = vec![(self.root.clone(), String::new())];
        'walk: while let Some((dir, dir_rel)) = stack.pop() {
            for scanned in self.scan_dir(&dir)? {
                let path = join_rel(&dir_rel, &scanned.entry.name);
                if scanned.descend {
                    stack.push((dir.join(&scanned.entry.name), path));
                } else if scanned.entry.kind == EntryKind::File && scanned.entry.name == name {
                    if hits.len() == limit {
                        truncated = true;
                        break 'walk;
                    }
                    hits.push(Found { path, size: scanned.entry.size.unwrap_or(0) });
                }
            }
        }
        hits.sort_by(|a, b| a.path.cmp(&b.path));
        Ok((hits, truncated))
    }

    /// フォルダに新しいファイルを書く。同じ名前があれば、拡張子の前に「 (1)」「 (2)」…を付けた名前で保存する
    /// （既にあるファイルは、決して上書きしない）。保存した名前を返す。
    /// 書きかけは一時ファイルに書き、できあがってから名前を付けるので、途中で止まっても壊れたファイルは残らない。
    /// 保存先のフォルダが無ければ、音楽フォルダの中に作る（「アーティスト／アルバム」のフォルダへ振り分けるため）。
    pub fn write_new(&self, folder: &str, name: &str, data: &[u8]) -> Result<String, SourceError> {
        // 名前は 1 つの普通の名前だけ（区切りや「.」「..」は不可）。先頭が「.」の名前は、一覧に出なくなるので断る
        match split_relative(name)?.as_slice() {
            [single] if *single == name && !name.starts_with('.') => {}
            _ => return Err(SourceError::InvalidPath),
        }
        let dir = Resolved { real: self.ensure_folder(folder)?, rel: String::new() };
        static COUNTER: AtomicUsize = AtomicUsize::new(0);
        let nanos = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
        let temp = dir.real.join(format!("{TEMP_PREFIX}{}-{nanos}-{}.tmp", std::process::id(), COUNTER.fetch_add(1, AtomicOrdering::SeqCst)));
        let written = fs::File::create_new(&temp).and_then(|mut file| file.write_all(data).and_then(|_| file.sync_all()));
        if let Err(e) = written {
            let _ = fs::remove_file(&temp);
            return Err(e.into());
        }
        let result = publish(&temp, &dir.real, name);
        let _ = fs::remove_file(&temp); // 名前を付けたあとは、一時ファイルの名前だけが残るので、消す
        result
    }
}

/// 一時ファイルに、空いている名前を付ける。ハードリンクは、同じ名前が既にあれば失敗するので、上書きしない。
/// ハードリンクを作れないファイルシステム（一部のネットワークドライブなど）では、空きを確かめてから名前を付け替える
fn publish(temp: &Path, dir: &Path, name: &str) -> Result<String, SourceError> {
    for n in 0..=MAX_RENAME_ATTEMPTS {
        let candidate = numbered_name(name, n);
        let target = dir.join(&candidate);
        match fs::symlink_metadata(&target) {
            Ok(_) => continue,
            Err(e) if e.kind() == io::ErrorKind::NotFound => {}
            Err(e) => return Err(e.into()),
        }
        match fs::hard_link(temp, &target) {
            Ok(()) => return Ok(candidate),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(_) => {
                fs::rename(temp, &target)?;
                return Ok(candidate);
            }
        }
    }
    Err(SourceError::NameTaken)
}

/// `n` 番目の候補名。0 ならそのまま、1 以上なら拡張子の前に「 (n)」を付ける
fn numbered_name(name: &str, n: u32) -> String {
    if n == 0 {
        return name.to_string();
    }
    match name.rfind('.') {
        // 先頭のドット（.bashrc など）は拡張子として扱わない
        Some(dot) if dot > 0 => format!("{} ({n}){}", &name[..dot], &name[dot..]),
        _ => format!("{name} ({n})"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 試験用の音楽フォルダ：
    ///   a.flac / sub/b.mp3 / sub/deep/c.wav / .hidden.mp3 / .trash/x.mp3 / note.txt
    fn library() -> (tempfile::TempDir, MusicDir) {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::create_dir_all(root.join("sub/deep")).unwrap();
        fs::create_dir_all(root.join(".trash")).unwrap();
        for (path, size) in [("a.flac", 3), ("sub/b.mp3", 5), ("sub/deep/c.wav", 7), (".hidden.mp3", 1), (".trash/x.mp3", 1), ("note.txt", 2)] {
            fs::write(root.join(path), vec![0u8; size]).unwrap();
        }
        let music = MusicDir::open(root).unwrap();
        (dir, music)
    }

    #[test]
    fn 開けるのはフォルダだけ() {
        let dir = tempfile::tempdir().unwrap();
        assert!(MusicDir::open(dir.path()).is_ok());
        assert!(MusicDir::open(&dir.path().join("none")).is_err());
        fs::write(dir.path().join("file"), "x").unwrap();
        assert!(MusicDir::open(&dir.path().join("file")).is_err());
    }

    #[test]
    fn 一覧はフォルダが先で_隠れた項目は出ない() {
        let (_dir, music) = library();
        let listing = music.list("").unwrap();
        assert_eq!(listing.path, "");
        let names: Vec<_> = listing.entries.iter().map(|e| (e.name.as_str(), e.kind)).collect();
        assert_eq!(names, vec![("sub", EntryKind::Folder), ("a.flac", EntryKind::File), ("note.txt", EntryKind::File)]);
        assert_eq!(listing.entries[1].size, Some(3));
        assert!(listing.entries[1].modified.is_some());
        // 前後の / は取り除かれ、中のフォルダも読める
        let sub = music.list("/sub/").unwrap();
        assert_eq!(sub.path, "sub");
        assert_eq!(sub.entries.iter().map(|e| e.name.as_str()).collect::<Vec<_>>(), vec!["deep", "b.mp3"]);
        // 画面が読む JSON の形（種類は小文字）
        let json = serde_json::to_value(&listing).unwrap();
        assert_eq!(json["entries"][0]["kind"], "folder");
        assert_eq!(json["entries"][1]["kind"], "file");
    }

    #[test]
    fn フォルダの外には出られない() {
        let (dir, music) = library();
        for bad in ["..", "sub/../..", "../x", "a\\b", "sub//deep", "./a.flac", "a\0"] {
            assert!(matches!(music.resolve(bad), Err(SourceError::InvalidPath)), "{bad:?}");
        }
        assert!(matches!(music.resolve("none.flac"), Err(SourceError::NotFound)));
        assert!(matches!(music.file_path("sub"), Err(SourceError::NotAFile)));
        assert!(matches!(music.list("a.flac"), Err(SourceError::NotADirectory)));
        // 外を指すシンボリックリンクは、通っても出られず、一覧にも出ない
        #[cfg(unix)]
        {
            let outside = tempfile::tempdir().unwrap();
            fs::write(outside.path().join("secret.mp3"), "x").unwrap();
            std::os::unix::fs::symlink(outside.path(), dir.path().join("escape")).unwrap();
            std::os::unix::fs::symlink(outside.path().join("secret.mp3"), dir.path().join("secret.mp3")).unwrap();
            assert!(matches!(music.resolve("escape/secret.mp3"), Err(SourceError::NotFound)));
            assert!(matches!(music.resolve("secret.mp3"), Err(SourceError::NotFound)));
            assert!(!music.list("").unwrap().entries.iter().any(|e| e.name == "escape" || e.name == "secret.mp3"));
        }
        let _ = dir;
    }

    #[cfg(unix)]
    #[test]
    fn フォルダの中を指すリンクは使えるが_走査では中へ入らない() {
        let (dir, music) = library();
        std::os::unix::fs::symlink(dir.path().join("sub"), dir.path().join("alias")).unwrap();
        std::os::unix::fs::symlink(dir.path().join("a.flac"), dir.path().join("a-link.flac")).unwrap();
        assert!(music.resolve("alias/b.mp3").is_ok());
        let tree = music.tree("", 100).unwrap();
        assert_eq!(tree.links, vec!["alias"]);
        assert!(tree.files.iter().any(|f| f.path == "a-link.flac"));
        assert!(!tree.files.iter().any(|f| f.path.starts_with("alias/")));
    }

    #[test]
    fn 走査は浅いものから順で_上限で打ち切る() {
        let (_dir, music) = library();
        let tree = music.tree("", 100).unwrap();
        let paths: Vec<_> = tree.files.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(paths, vec!["a.flac", "note.txt", "sub/b.mp3", "sub/deep/c.wav"]);
        assert!(!tree.truncated && tree.links.is_empty());
        // フォルダを指定すると、そこからの相対パス
        let sub = music.tree("sub", 100).unwrap();
        assert_eq!(sub.files.iter().map(|f| f.path.as_str()).collect::<Vec<_>>(), vec!["b.mp3", "deep/c.wav"]);
        // 上限
        let cut = music.tree("", 2).unwrap();
        assert!(cut.truncated);
        assert_eq!(cut.files.len(), 1, "フォルダも数えて 2 項目で止まるので、ファイルは 1 つだけ");
    }

    #[test]
    fn 同じ名前のファイルを音楽フォルダ全体から探す() {
        let (dir, music) = library();
        fs::create_dir_all(dir.path().join("other")).unwrap();
        fs::write(dir.path().join("other/b.mp3"), "xx").unwrap();
        fs::write(dir.path().join("other/B.mp3"), "x").unwrap(); // 大文字・小文字が違う名前は別
        let (hits, truncated) = music.find_files_named("b.mp3", 10).unwrap();
        assert_eq!(hits.iter().map(|h| (h.path.as_str(), h.size)).collect::<Vec<_>>(), vec![("other/b.mp3", 2), ("sub/b.mp3", 5)]);
        assert!(!truncated);
        let (hits, truncated) = music.find_files_named("b.mp3", 1).unwrap();
        assert_eq!(hits.len(), 1);
        assert!(truncated);
    }

    #[test]
    fn 書き込みは同じ名前を上書きせず_番号を付けて保存する() {
        let (dir, music) = library();
        assert_eq!(music.write_new("sub", "new.flac", b"one").unwrap(), "new.flac");
        assert_eq!(music.write_new("sub", "new.flac", b"two").unwrap(), "new (1).flac");
        assert_eq!(music.write_new("sub", "new.flac", b"three").unwrap(), "new (2).flac");
        assert_eq!(fs::read(dir.path().join("sub/new.flac")).unwrap(), b"one");
        assert_eq!(fs::read(dir.path().join("sub/new (1).flac")).unwrap(), b"two");
        // 拡張子が無い名前
        assert_eq!(music.write_new("", "README", b"x").unwrap(), "README");
        assert_eq!(music.write_new("", "README", b"y").unwrap(), "README (1)");
        // 一時ファイルは残らない
        let leftovers: Vec<_> = fs::read_dir(dir.path().join("sub")).unwrap().flatten().filter(|e| e.file_name().to_string_lossy().starts_with(TEMP_PREFIX)).collect();
        assert!(leftovers.is_empty());
        // 同じ名前のフォルダがあるときは、そのフォルダを壊さず、番号を付けて保存する
        assert_eq!(music.write_new("", "sub", b"z").unwrap(), "sub (1)");
        assert!(dir.path().join("sub").is_dir());
    }

    #[test]
    fn 書き込み先と名前は検査する() {
        let (_dir, music) = library();
        for name in ["", "a/b.flac", "..", ".", "a\\b", ".hidden.flac"] {
            assert!(matches!(music.write_new("", name, b"x"), Err(SourceError::InvalidPath)), "{name:?}");
        }
        assert!(matches!(music.write_new("a.flac", "x.flac", b"x"), Err(SourceError::NotADirectory)));
        assert!(matches!(music.write_new("../out", "x.flac", b"x"), Err(SourceError::InvalidPath)));
        assert!(matches!(music.write_new(".hidden-folder", "x.flac", b"x"), Err(SourceError::InvalidPath)));
        // 名前が正しくないときは、保存先のフォルダも作らない
        assert!(matches!(music.write_new("new-folder", "a/b.flac", b"x"), Err(SourceError::InvalidPath)));
        assert!(!music.root().join("new-folder").exists());
    }

    #[test]
    fn 保存先のフォルダが無ければ_浅いほうから作る() {
        let (_dir, music) = library();
        let saved = music.write_new("新しい/アーティスト/アルバム", "曲.flac", b"x").unwrap();
        assert_eq!(saved, "曲.flac");
        assert_eq!(fs::read(music.root().join("新しい/アーティスト/アルバム/曲.flac")).unwrap(), b"x");
        // 外を指すリンクの先には、作らない
        let outside = tempfile::tempdir().unwrap();
        std::os::unix::fs::symlink(outside.path(), music.root().join("escape")).unwrap();
        assert!(matches!(music.write_new("escape/sub", "x.flac", b"x"), Err(SourceError::NotFound)));
        assert!(fs::read_dir(outside.path()).unwrap().next().is_none());
    }

    #[test]
    fn 番号つきの名前の付け方() {
        assert_eq!(numbered_name("a.flac", 0), "a.flac");
        assert_eq!(numbered_name("a.flac", 3), "a (3).flac");
        assert_eq!(numbered_name("a.tar.gz", 1), "a.tar (1).gz");
        assert_eq!(numbered_name(".bashrc", 1), ".bashrc (1)");
        assert_eq!(numbered_name("海", 2), "海 (2)");
    }

    #[test]
    fn エラーは_api_のエラーに変わる() {
        let code = |e: SourceError| ApiError::from(e).code();
        assert_eq!(code(SourceError::InvalidPath), "invalid_source_path");
        assert_eq!(code(SourceError::NotFound), "source_file_unavailable");
        assert_eq!(ApiError::from(SourceError::NotFound).status(), StatusCode::NOT_FOUND);
        assert_eq!(code(SourceError::Io(io::Error::from(io::ErrorKind::PermissionDenied))), "source_not_writable");
        assert_eq!(code(SourceError::Io(io::Error::other("x"))), "internal_error");
    }
}
