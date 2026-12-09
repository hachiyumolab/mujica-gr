// 音楽フォルダのファイルの変更を見張り、変わった曲だけを自動で読み直す。
//
// ファイルの大きさ（size）と更新日時（mtime）だけを見る。中身を読むのは、変わった曲だけ。
// 全曲を定期的に読み直すより、ずっと軽い（stat は、曲 1 万件でも数秒で済む）。
// 同じ大きさのまま、中身だけが変わって、更新日時も変わらない場合は見つけられない。そのときは手動の再スキャンを使う。
//
// 見張りが読み直した曲は、内容の指紋が変わるので、曲の解析（analysis.rs）も、あとで自動でやり直される。

use std::collections::HashMap;
use std::path::Path;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use crate::api::{self, AppState};
use crate::database::{self, WatchRow};

/// 見張りの間隔
const INTERVAL: Duration = Duration::from_secs(5 * 60);
/// 更新日時がこれより新しいファイルは、コピーの途中かもしれないので、次の回に回す
const SETTLE: Duration = Duration::from_secs(10);
/// 1 回に DB から読む曲の数
const PAGE: u32 = 500;
/// 1 曲を読み直したあとの休み（サーバーの負担を抑える）
const PAUSE: Duration = Duration::from_millis(200);

/// ファイルの更新日時（UNIX 時刻のミリ秒）。測れなければ None
pub fn modified_ms(path: &Path) -> Option<i64> {
    let modified = std::fs::metadata(path).ok()?.modified().ok()?;
    let duration = modified.duration_since(UNIX_EPOCH).ok()?;
    i64::try_from(duration.as_millis()).ok()
}

/// 1 曲について、ファイルを見て決めたこと
#[derive(Debug, PartialEq, Eq)]
enum Verdict {
    /// 変わっていない
    Unchanged,
    /// 更新日時がまだ記録されていない曲。大きさが合っていれば、今のファイルを基準にする（読み直さない）
    Baseline(i64),
    /// 変わった（または、無くなっていたファイルが戻った）ので、読み直す
    Reread,
    /// ファイルが無くなった。参照切れとして記録する
    Gone,
    /// 書き込み中かもしれない・読めない。次の回に回す
    Wait,
}

/// ファイルの今の状態（大きさと更新日時）。ファイルが無ければ `Ok(None)`、読めなければ `Err`
type Stat = Result<Option<(u64, i64)>, ()>;

fn judge(row: &WatchRow, stat: &Stat, now_ms: i64, settle_ms: i64) -> Verdict {
    let (size, modified) = match stat {
        Err(()) => return Verdict::Wait,
        Ok(None) => return if row.missing { Verdict::Unchanged } else { Verdict::Gone },
        Ok(Some(found)) => *found,
    };
    // 更新日時が「ついさっき」なら、コピーの途中かもしれない（未来の日時は、時計のずれなので待たない）
    if (0..settle_ms).contains(&(now_ms - modified)) {
        return Verdict::Wait;
    }
    if row.missing {
        return Verdict::Reread;
    }
    match row.modified_ms {
        None if size == row.file_size => Verdict::Baseline(modified),
        Some(recorded) if recorded == modified && size == row.file_size => Verdict::Unchanged,
        _ => Verdict::Reread,
    }
}

/// 音楽フォルダのファイルの状態を調べる（ブロッキング）
fn stat_of(music: &crate::music::MusicDir, source_path: &str) -> Stat {
    use crate::music::SourceError;
    match music.file_path(source_path) {
        Ok(real) => match std::fs::metadata(&real) {
            // 更新日時を測れないファイルは、判定できないので待つ
            Ok(meta) => match modified_ms(&real) {
                Some(modified) => Ok(Some((meta.len(), modified))),
                None => Err(()),
            },
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(_) => Err(()),
        },
        // 無い・フォルダになった・外へ出た、は、ファイルが無いのと同じ
        Err(SourceError::NotFound | SourceError::NotAFile | SourceError::NotADirectory | SourceError::InvalidPath) => Ok(None),
        Err(SourceError::Io(_)) | Err(SourceError::NameTaken) => Err(()),
    }
}

/// 1 回の見張りの結果
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Summary {
    pub checked: usize,
    pub baselined: usize,
    pub reread: usize,
    pub gone: usize,
    pub failed: usize,
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|d| i64::try_from(d.as_millis()).ok())
        .unwrap_or(0)
}

/// 全曲を 1 回見張る。`failed` は、読み直しに失敗した曲の（大きさ, 更新日時）。ファイルがそのままなら、同じ失敗を繰り返さない
async fn scan_once(
    state: &AppState,
    settle: Duration,
    pause: Duration,
    failed: &mut HashMap<String, (u64, i64)>,
) -> Summary {
    let mut summary = Summary::default();
    let settle_ms = i64::try_from(settle.as_millis()).unwrap_or(i64::MAX);
    let mut cursor = String::new();
    loop {
        let path = state.database_path.clone();
        let after = cursor.clone();
        let music = state.music.clone();
        let page = tokio::task::spawn_blocking(move || {
            let rows = database::watch_rows(&path, &after, PAGE)?;
            let stats: Vec<Stat> = rows.iter().map(|row| stat_of(&music, &row.source_path)).collect();
            Ok::<_, crate::error::ApiError>(rows.into_iter().zip(stats).collect::<Vec<_>>())
        })
        .await;
        let page = match page {
            Ok(Ok(page)) => page,
            Ok(Err(e)) => {
                eprintln!("ファイルの見張りで、曲の一覧を読めませんでした: {}", e.message());
                return summary;
            }
            Err(e) => {
                eprintln!("ファイルの見張りが中断されました: {e}");
                return summary;
            }
        };
        let Some((last, _)) = page.last() else { return summary };
        cursor = last.id.clone();
        for (row, stat) in page {
            summary.checked += 1;
            match judge(&row, &stat, now_ms(), settle_ms) {
                Verdict::Unchanged | Verdict::Wait => {}
                Verdict::Baseline(modified) => {
                    let path = state.database_path.clone();
                    let id = row.id.clone();
                    let saved = tokio::task::spawn_blocking(move || database::set_source_modified(&path, &id, modified)).await;
                    if matches!(saved, Ok(Ok(()))) {
                        summary.baselined += 1;
                    }
                }
                Verdict::Gone => {
                    let path = state.database_path.clone();
                    let (id, source) = (row.id.clone(), row.source_path.clone());
                    let saved = tokio::task::spawn_blocking(move || database::set_source_missing(&path, &id, &source, true)).await;
                    if matches!(saved, Ok(Ok(()))) {
                        summary.gone += 1;
                    }
                }
                Verdict::Reread => {
                    let seen = stat.ok().flatten();
                    // 前回、同じ状態のファイルで失敗した曲は、ファイルが変わるまで読み直さない
                    if let (Some(seen), Some(before)) = (seen, failed.get(&row.id)) {
                        if seen == *before {
                            continue;
                        }
                    }
                    match api::import_source_path(state.clone(), row.source_path.clone(), Some((row.id.clone(), row.source_path.clone()))).await {
                        Ok(_) => {
                            failed.remove(&row.id);
                            summary.reread += 1;
                        }
                        Err(e) => {
                            eprintln!("変わったファイルを読み直せませんでした（{}）: {}", row.id, e.message());
                            if let Some(seen) = seen {
                                failed.insert(row.id.clone(), seen);
                            }
                            summary.failed += 1;
                        }
                    }
                    tokio::time::sleep(pause).await;
                }
            }
        }
    }
}

/// サーバーの起動時に呼ぶ。裏で、決まった間隔で音楽フォルダのファイルの変更を見張る
pub fn spawn_worker(state: AppState) {
    tokio::spawn(async move {
        eprintln!("音楽フォルダのファイルの変更を、{} 分おきに見張ります", INTERVAL.as_secs() / 60);
        let mut failed = HashMap::new();
        loop {
            let summary = scan_once(&state, SETTLE, PAUSE, &mut failed).await;
            if summary.reread + summary.gone + summary.failed > 0 {
                eprintln!(
                    "ファイルの見張り：{} 曲を確認し、{} 曲を読み直し、{} 曲が見つからず、{} 曲は読み直せませんでした",
                    summary.checked, summary.reread, summary.gone, summary.failed
                );
            }
            tokio::time::sleep(INTERVAL).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::music::MusicDir;
    use std::sync::Arc;

    fn row(file_size: u64, modified_ms: Option<i64>, missing: bool) -> WatchRow {
        WatchRow { id: "t".into(), source_path: "a.wav".into(), file_size, modified_ms, missing }
    }

    #[test]
    fn 大きさも更新日時も同じなら何もしない() {
        let v = judge(&row(100, Some(5_000), false), &Ok(Some((100, 5_000))), 1_000_000, 10_000);
        assert_eq!(v, Verdict::Unchanged);
    }

    #[test]
    fn 大きさか更新日時が違えば読み直す() {
        assert_eq!(judge(&row(100, Some(5_000), false), &Ok(Some((101, 5_000))), 1_000_000, 10_000), Verdict::Reread);
        assert_eq!(judge(&row(100, Some(5_000), false), &Ok(Some((100, 6_000))), 1_000_000, 10_000), Verdict::Reread);
    }

    #[test]
    fn 更新日時がまだ無い曲は_大きさが合えば基準にするだけで読み直さない() {
        assert_eq!(judge(&row(100, None, false), &Ok(Some((100, 5_000))), 1_000_000, 10_000), Verdict::Baseline(5_000));
        // 大きさが違えば、移行より前に変わっていたので読み直す
        assert_eq!(judge(&row(100, None, false), &Ok(Some((250, 5_000))), 1_000_000, 10_000), Verdict::Reread);
    }

    #[test]
    fn ついさっき書かれたファイルは_次の回に回す() {
        // 3 秒前に更新された（コピーの途中かもしれない）
        assert_eq!(judge(&row(100, Some(5_000), false), &Ok(Some((999, 997_000))), 1_000_000, 10_000), Verdict::Wait);
        // 未来の日時（時計のずれ）は、待たずに判定する
        assert_eq!(judge(&row(100, Some(5_000), false), &Ok(Some((999, 2_000_000))), 1_000_000, 10_000), Verdict::Reread);
    }

    #[test]
    fn 無くなったファイルは参照切れにし_戻ったら読み直す() {
        assert_eq!(judge(&row(100, Some(5_000), false), &Ok(None), 1_000_000, 10_000), Verdict::Gone);
        // 既に参照切れなら、何度も記録しない
        assert_eq!(judge(&row(100, Some(5_000), true), &Ok(None), 1_000_000, 10_000), Verdict::Unchanged);
        // 戻ってきた
        assert_eq!(judge(&row(100, Some(5_000), true), &Ok(Some((100, 5_000))), 1_000_000, 10_000), Verdict::Reread);
    }

    #[test]
    fn 読めないファイルは待つ() {
        assert_eq!(judge(&row(100, Some(5_000), false), &Err(()), 1_000_000, 10_000), Verdict::Wait);
    }

    fn wav(seconds: u32) -> Vec<u8> {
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
        bytes
    }

    fn setup() -> (tempfile::TempDir, std::path::PathBuf, AppState) {
        let dir = tempfile::tempdir().unwrap();
        let music = dir.path().join("music");
        std::fs::create_dir_all(&music).unwrap();
        let db = dir.path().join("catalog.sqlite");
        database::initialize(&db).unwrap();
        let state = AppState { database_path: Arc::new(db), music: Arc::new(MusicDir::open(&music).unwrap()) };
        (dir, music, state)
    }

    // 時計の影響を受けないよう、見張りは「待たない」設定で回す
    async fn scan(state: &AppState, failed: &mut HashMap<String, (u64, i64)>) -> Summary {
        scan_once(state, Duration::ZERO, Duration::ZERO, failed).await
    }

    #[tokio::test]
    async fn ファイルが書き換わると_自動で読み直し_指紋も変わる() {
        let (_dir, music, state) = setup();
        std::fs::write(music.join("a.wav"), wav(1)).unwrap();
        let track = api::import_source_path(state.clone(), "a.wav".into(), None).await.unwrap();
        let before = database::get(&state.database_path, &track.id).unwrap().unwrap();
        assert_eq!(before.duration_ms, 1000);
        let mut failed = HashMap::new();

        // 変わっていなければ、何もしない（登録のときに、更新日時も記録している）
        assert_eq!(scan(&state, &mut failed).await, Summary { checked: 1, ..Summary::default() });

        // 音声を差し替える（大きさが変わる）
        std::fs::write(music.join("a.wav"), wav(3)).unwrap();
        assert_eq!(scan(&state, &mut failed).await, Summary { checked: 1, reread: 1, ..Summary::default() });
        let after = database::get(&state.database_path, &track.id).unwrap().unwrap();
        assert_eq!(after.id, track.id, "曲の ID は変わらない");
        assert_eq!(after.duration_ms, 3000);
        assert_ne!(after.content_hash, before.content_hash, "指紋が変わるので、解析もやり直される");
        // 読み直したあとは、変わっていない扱いに戻る
        assert_eq!(scan(&state, &mut failed).await.reread, 0);
    }

    #[tokio::test]
    async fn 大きさが同じでも_更新日時が変われば読み直す() {
        let (_dir, music, state) = setup();
        std::fs::write(music.join("a.wav"), wav(1)).unwrap();
        api::import_source_path(state.clone(), "a.wav".into(), None).await.unwrap();
        let mut failed = HashMap::new();
        let file = std::fs::File::options().write(true).open(music.join("a.wav")).unwrap();
        file.set_modified(SystemTime::now() - Duration::from_secs(3600)).unwrap();
        assert_eq!(scan(&state, &mut failed).await.reread, 1);
    }

    #[tokio::test]
    async fn 消えたファイルは参照切れにし_戻ったら直る() {
        let (_dir, music, state) = setup();
        std::fs::write(music.join("a.wav"), wav(1)).unwrap();
        let track = api::import_source_path(state.clone(), "a.wav".into(), None).await.unwrap();
        let mut failed = HashMap::new();

        std::fs::remove_file(music.join("a.wav")).unwrap();
        assert_eq!(scan(&state, &mut failed).await.gone, 1);
        assert!(database::get(&state.database_path, &track.id).unwrap().unwrap().source_missing);
        assert_eq!(scan(&state, &mut failed).await.gone, 0, "同じ記録を繰り返さない");

        std::fs::write(music.join("a.wav"), wav(1)).unwrap();
        assert_eq!(scan(&state, &mut failed).await.reread, 1);
        assert!(!database::get(&state.database_path, &track.id).unwrap().unwrap().source_missing);
    }

    #[tokio::test]
    async fn 古い_db_から移行した曲は_最初の回に基準だけ記録して読み直さない() {
        let (_dir, music, state) = setup();
        std::fs::write(music.join("a.wav"), wav(1)).unwrap();
        let track = api::import_source_path(state.clone(), "a.wav".into(), None).await.unwrap();
        // 更新日時が無い状態（版 15 以前の DB から移行した直後）にする
        rusqlite::Connection::open(&*state.database_path)
            .unwrap()
            .execute("UPDATE tracks SET source_modified_ms = NULL WHERE id = ?1", [&track.id])
            .unwrap();
        let mut failed = HashMap::new();
        let first = scan(&state, &mut failed).await;
        assert_eq!((first.baselined, first.reread), (1, 0));
        let second = scan(&state, &mut failed).await;
        assert_eq!((second.baselined, second.reread), (0, 0));
    }

    #[tokio::test]
    async fn 読めないファイルに変わったら_同じ状態のあいだは読み直しを繰り返さない() {
        let (_dir, music, state) = setup();
        std::fs::write(music.join("a.wav"), wav(1)).unwrap();
        let track = api::import_source_path(state.clone(), "a.wav".into(), None).await.unwrap();
        let mut failed = HashMap::new();

        // コピーが途中で止まって、音声として読めなくなった
        std::fs::write(music.join("a.wav"), b"broken").unwrap();
        let first = scan(&state, &mut failed).await;
        assert_eq!((first.reread, first.failed), (0, 1));
        let second = scan(&state, &mut failed).await;
        assert_eq!((second.reread, second.failed), (0, 0), "ファイルが変わるまで、同じ失敗を繰り返さない");
        // 曲の行は、前の情報のまま残る
        assert_eq!(database::get(&state.database_path, &track.id).unwrap().unwrap().duration_ms, 1000);

        // 正しいファイルに直れば、読み直す
        std::fs::write(music.join("a.wav"), wav(2)).unwrap();
        assert_eq!(scan(&state, &mut failed).await.reread, 1);
    }
}
