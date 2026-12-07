//! 端末へのダウンロード（要件 F25）と、細い回線での再生のために、音声を小さくする（AAC に変換する）。
//!
//! - 変換するのは、`?quality=standard|saver` を付けて頼まれたときだけ。指定が無ければ元のファイルのまま。
//! - 変換には ffmpeg を使う（サーバーの Docker イメージに入れてある）。無いとき・変換できないときは、元のファイルを返す（保存はできるように）。
//! - 変換したファイルは、カタログの隣の `transcode/` に置いて使い回す（2 台目の端末は待たずに受け取れる）。合計が上限を超えたら、古く使ったものから消す。
//! - 同時に変換するのは 2 曲まで（サーバーの CPU を使い切らないように）。

use std::future::Future;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::SystemTime;

use tokio::sync::Semaphore;

/// 変換したファイルを置いておく合計の上限（20 GiB）。
pub const CACHE_CAP_BYTES: u64 = 20 * 1024 * 1024 * 1024;
/// 同時に変換する数。
const MAX_PARALLEL: usize = 2;

/// ダウンロードの品質。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Quality {
    /// 元のファイルのまま
    Original,
    /// 標準（AAC 160kbps。元の約半分の大きさ）
    Standard,
    /// 省容量（AAC 96kbps。元の約 3 分の 1）
    Saver,
}

impl Quality {
    /// `?quality=` の値を読む。無い・空なら元の音質。知らない値はエラー。
    pub fn parse(value: Option<&str>) -> Result<Self, String> {
        match value.unwrap_or("").trim() {
            "" | "original" => Ok(Self::Original),
            "standard" => Ok(Self::Standard),
            "saver" => Ok(Self::Saver),
            other => Err(format!("品質の指定が正しくありません: {other}（original・standard・saver のどれか）")),
        }
    }

    /// 応答の `X-Mujica-Quality` に入れる名前。
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Original => "original",
            Self::Standard => "standard",
            Self::Saver => "saver",
        }
    }

    fn target_kbps(self) -> Option<u32> {
        match self {
            Self::Original => None,
            Self::Standard => Some(160),
            Self::Saver => Some(96),
        }
    }
}

/// 変換するかを決める。変換するなら目標のビットレート（kbps）を返す。
/// 元より 2 割以上小さくならないとき（元が 128kbps の曲を 160kbps にする、など）は変換しない。
/// 音は良くならず、大きくなるだけだから。元のビットレートが分からないときは変換する。
pub fn plan(quality: Quality, source_kbps: Option<u32>) -> Option<u32> {
    let target = quality.target_kbps()?;
    match source_kbps {
        Some(source) if u64::from(target) * 10 > u64::from(source) * 8 => None,
        _ => Some(target),
    }
}

/// 変換したファイルの名前。同じ中身の曲は同じ名前になるよう、内容のハッシュ（無ければ曲 ID）を使う。
pub fn cache_name(content_hash: Option<&str>, id: &str, kbps: u32) -> String {
    let key: String = content_hash
        .unwrap_or(id)
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
        .collect();
    format!("{key}-{kbps}k.m4a")
}

/// 置き場所の合計が上限を超えているとき、消すファイルを決める（最後に使った時刻が古いものから）。
pub fn prune_plan(mut files: Vec<(PathBuf, u64, SystemTime)>, cap: u64) -> Vec<PathBuf> {
    let mut total: u64 = files.iter().map(|(_, size, _)| size).sum();
    files.sort_by_key(|(_, _, used)| *used);
    let mut remove = Vec::new();
    for (path, size, _) in files {
        if total <= cap {
            break;
        }
        total -= size;
        remove.push(path);
    }
    remove
}

/// 変換の結果。
#[derive(Debug)]
pub enum TranscodeError {
    /// ffmpeg が無い
    Unavailable,
    /// 元のファイルを取れない・変換に失敗した
    Failed(String),
}

fn permits() -> &'static Semaphore {
    static PERMITS: OnceLock<Semaphore> = OnceLock::new();
    PERMITS.get_or_init(|| Semaphore::new(MAX_PARALLEL))
}

/// 使う ffmpeg（`MUJICA_FFMPEG` で変えられる。テストでも使う）。
pub fn ffmpeg_command() -> String {
    std::env::var("MUJICA_FFMPEG").unwrap_or_else(|_| "ffmpeg".to_owned())
}

/// 変換したファイルを返す。置き場所にあればそれを使い、無ければ `fetch` で元のファイルを取ってきて変換する。
/// `fetch(保存先)` は、元の音声を保存先のファイルに書く。
pub async fn transcoded<F, Fut>(
    cache_dir: &Path,
    name: &str,
    kbps: u32,
    fetch: F,
) -> Result<PathBuf, TranscodeError>
where
    F: FnOnce(PathBuf) -> Fut,
    Fut: Future<Output = Result<(), String>>,
{
    let path = cache_dir.join(name);
    if touch(&path) {
        return Ok(path);
    }
    let _permit = permits()
        .acquire()
        .await
        .map_err(|e| TranscodeError::Failed(format!("変換の順番待ちに失敗しました: {e}")))?;
    // 待っている間に、ほかの頼みで同じ曲が変換されていれば、それを使う
    if touch(&path) {
        return Ok(path);
    }
    std::fs::create_dir_all(cache_dir)
        .map_err(|e| TranscodeError::Failed(format!("変換の置き場所を作れません: {e}")))?;

    // 元のファイルは一時ファイルに取ってくる（変換が終わったら消える）
    let source = tempfile::Builder::new()
        .prefix(".source-")
        .tempfile_in(cache_dir)
        .map_err(|e| TranscodeError::Failed(format!("一時ファイルを作れません: {e}")))?;
    fetch(source.path().to_path_buf())
        .await
        .map_err(TranscodeError::Failed)?;

    // 書きかけは .part に書き、できあがってから名前を変える（途中で止まっても、壊れたファイルを返さない）。
    // 書きかけの名前は変換ごとに変える。2 台の端末が同じ曲を同時に頼んでも、同じファイルに書き合って壊れないように
    let part = cache_dir.join(format!("{name}.{}.part", uuid::Uuid::new_v4()));
    let first = run_ffmpeg(source.path(), &part, kbps, true).await;
    let result = match first {
        Err(TranscodeError::Failed(_)) => run_ffmpeg(source.path(), &part, kbps, false).await, // ジャケットを付けられない形式なら、音だけで
        other => other,
    };
    if let Err(e) = result {
        let _ = std::fs::remove_file(&part);
        return Err(e);
    }
    std::fs::rename(&part, &path)
        .map_err(|e| TranscodeError::Failed(format!("変換したファイルを置けません: {e}")))?;
    prune(cache_dir, CACHE_CAP_BYTES);
    Ok(path)
}

/// あれば、最後に使った時刻を今にする（古いものから消すときの順番に使う）。
fn touch(path: &Path) -> bool {
    match std::fs::OpenOptions::new().append(true).open(path) {
        Ok(file) => {
            let _ = file.set_modified(SystemTime::now());
            true
        }
        Err(_) => false,
    }
}

/// ffmpeg で AAC（m4a）に変換する。タグはそのまま、`with_cover` ならジャケットも引き継ぐ。
async fn run_ffmpeg(input: &Path, output: &Path, kbps: u32, with_cover: bool) -> Result<(), TranscodeError> {
    let mut command = tokio::process::Command::new(ffmpeg_command());
    command.args(["-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-i"]);
    command.arg(input);
    command.args(["-map", "0:a:0"]);
    if with_cover {
        command.args(["-map", "0:v:0?", "-c:v", "copy", "-disposition:v:0", "attached_pic"]);
    } else {
        command.arg("-vn");
    }
    command.args(["-c:a", "aac", "-b:a", &format!("{kbps}k"), "-map_metadata", "0", "-movflags", "+faststart", "-f", "ipod"]);
    command.arg(output);
    command.kill_on_drop(true);
    let out = match command.output().await {
        Ok(out) => out,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Err(TranscodeError::Unavailable),
        Err(e) => return Err(TranscodeError::Failed(format!("ffmpeg を起動できません: {e}"))),
    };
    if out.status.success() {
        Ok(())
    } else {
        Err(TranscodeError::Failed(format!(
            "変換に失敗しました: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        )))
    }
}

/// 置き場所の合計が上限を超えていたら、古く使ったものから消す。
/// 変換の途中でサーバーが止まって残った書きかけ（.part・.source-）も、1 時間より古ければ消す
fn prune(cache_dir: &Path, cap: u64) {
    let Ok(entries) = std::fs::read_dir(cache_dir) else { return };
    let entries: Vec<std::fs::DirEntry> = entries.flatten().collect();
    let hour_ago = SystemTime::now() - std::time::Duration::from_secs(60 * 60);
    for entry in &entries {
        let name = entry.file_name().to_string_lossy().into_owned();
        let leftover = name.ends_with(".part") || name.starts_with(".source-");
        let old = entry.metadata().and_then(|m| m.modified()).map(|t| t < hour_ago).unwrap_or(false);
        if leftover && old {
            let _ = std::fs::remove_file(entry.path());
        }
    }
    let files: Vec<(PathBuf, u64, SystemTime)> = entries
        .iter()
        .filter(|entry| entry.file_name().to_string_lossy().ends_with(".m4a"))
        .filter_map(|entry| {
            let meta = entry.metadata().ok()?;
            Some((entry.path(), meta.len(), meta.modified().ok()?))
        })
        .collect();
    for path in prune_plan(files, cap) {
        let _ = std::fs::remove_file(path);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn quality_parses_known_names_and_rejects_others() {
        assert_eq!(Quality::parse(None).unwrap(), Quality::Original);
        assert_eq!(Quality::parse(Some("")).unwrap(), Quality::Original);
        assert_eq!(Quality::parse(Some("standard")).unwrap(), Quality::Standard);
        assert_eq!(Quality::parse(Some("saver")).unwrap(), Quality::Saver);
        assert!(Quality::parse(Some("best")).is_err());
    }

    #[test]
    fn plan_skips_original_and_files_that_would_not_get_smaller() {
        assert_eq!(plan(Quality::Original, Some(320)), None);
        assert_eq!(plan(Quality::Standard, Some(320)), Some(160));
        assert_eq!(plan(Quality::Saver, Some(320)), Some(96));
        // 128kbps の曲を 160kbps にはしない（大きくなるだけ）
        assert_eq!(plan(Quality::Standard, Some(128)), None);
        // 192kbps → 160kbps は 2 割も小さくならないので変換しない。96kbps なら変換する
        assert_eq!(plan(Quality::Standard, Some(192)), None);
        assert_eq!(plan(Quality::Saver, Some(192)), Some(96));
        // 元のビットレートが分からないときは変換する
        assert_eq!(plan(Quality::Standard, None), Some(160));
    }

    #[test]
    fn cache_name_prefers_the_content_hash_and_strips_unsafe_characters() {
        assert_eq!(cache_name(Some("abc123"), "id-1", 160), "abc123-160k.m4a");
        assert_eq!(cache_name(None, "id-1", 96), "id-1-96k.m4a");
        assert_eq!(cache_name(None, "../x/y", 96), "xy-96k.m4a");
    }

    #[test]
    fn prune_plan_removes_the_least_recently_used_until_under_the_cap() {
        let at = |secs| SystemTime::UNIX_EPOCH + Duration::from_secs(secs);
        let files = vec![
            (PathBuf::from("new"), 40, at(300)),
            (PathBuf::from("old"), 40, at(100)),
            (PathBuf::from("mid"), 40, at(200)),
        ];
        assert_eq!(prune_plan(files.clone(), 120), Vec::<PathBuf>::new());
        assert_eq!(prune_plan(files.clone(), 100), vec![PathBuf::from("old")]);
        assert_eq!(prune_plan(files, 40), vec![PathBuf::from("old"), PathBuf::from("mid")]);
    }

    // ffmpeg がある環境だけで、本当に変換して小さくなることを確かめる
    #[tokio::test]
    async fn transcodes_to_a_smaller_m4a_and_reuses_it() {
        let make = std::process::Command::new(ffmpeg_command())
            .args(["-version"])
            .output();
        if make.map(|o| !o.status.success()).unwrap_or(true) {
            eprintln!("ffmpeg が無いので、このテストは飛ばします");
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        // 10 秒の 320kbps の MP3 を作って、元のファイルの代わりにする
        let source = dir.path().join("source.mp3");
        let made = std::process::Command::new(ffmpeg_command())
            .args(["-nostdin", "-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=10", "-c:a", "libmp3lame", "-b:a", "320k"])
            .arg(&source)
            .status()
            .unwrap();
        if !made.success() {
            eprintln!("MP3 を作れない ffmpeg なので、このテストは飛ばします");
            return;
        }
        let original = std::fs::metadata(&source).unwrap().len();
        let cache = dir.path().join("transcode");
        let fetches = std::sync::atomic::AtomicUsize::new(0);
        let fetch = |to: PathBuf| {
            fetches.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            let from = source.clone();
            async move { std::fs::copy(from, to).map(|_| ()).map_err(|e| e.to_string()) }
        };
        let path = transcoded(&cache, "song-96k.m4a", 96, fetch).await.unwrap();
        let size = std::fs::metadata(&path).unwrap().len();
        assert!(size < original / 2, "96kbps は元の半分より小さい: {size} / {original}");
        let leftovers: Vec<_> = std::fs::read_dir(&cache).unwrap().flatten()
            .filter(|e| e.file_name().to_string_lossy().ends_with(".part")).collect();
        assert!(leftovers.is_empty(), "書きかけは残らない");
        // 2 回目は変換し直さず、置いてあるものを使う
        let again = transcoded(&cache, "song-96k.m4a", 96, |to: PathBuf| {
            fetches.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            async move { Err::<(), String>(format!("呼ばれないはず: {}", to.display())) }
        })
        .await
        .unwrap();
        assert_eq!(again, path);
        assert_eq!(fetches.load(std::sync::atomic::Ordering::SeqCst), 1);
    }

    // 同じ曲を同時に 2 つ変換しても（2 台の端末が同時に頼んだなど）、壊れたファイルや書きかけが残らない
    #[tokio::test]
    async fn converting_the_same_track_twice_at_once_leaves_one_whole_file() {
        if std::process::Command::new(ffmpeg_command()).arg("-version").output().map(|o| !o.status.success()).unwrap_or(true) {
            eprintln!("ffmpeg が無いので、このテストは飛ばします");
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("source.mp3");
        let made = std::process::Command::new(ffmpeg_command())
            .args(["-nostdin", "-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=330:duration=8", "-c:a", "libmp3lame", "-b:a", "320k"])
            .arg(&source)
            .status()
            .unwrap();
        if !made.success() {
            return;
        }
        let cache = dir.path().join("transcode");
        let fetch = |to: PathBuf| {
            let from = source.clone();
            async move { std::fs::copy(from, to).map(|_| ()).map_err(|e| e.to_string()) }
        };
        let (a, b) = tokio::join!(transcoded(&cache, "same-96k.m4a", 96, fetch), transcoded(&cache, "same-96k.m4a", 96, fetch));
        let path = a.unwrap();
        assert_eq!(path, b.unwrap());
        let names: Vec<String> = std::fs::read_dir(&cache).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
        assert_eq!(names, vec!["same-96k.m4a".to_string()], "完成したファイルが 1 つだけ: {names:?}");
        // できたファイルが、壊れていない音声として読める
        let probe = std::process::Command::new(ffmpeg_command())
            .args(["-nostdin", "-v", "error", "-i"])
            .arg(&path)
            .args(["-f", "null", "-"])
            .output()
            .unwrap();
        assert!(probe.status.success() && probe.stderr.is_empty(), "壊れていない: {}", String::from_utf8_lossy(&probe.stderr));
    }
}
