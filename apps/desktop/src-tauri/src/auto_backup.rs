// サーバーのバックアップを、パソコンの決めたフォルダへ、自動で保存する部分。Tauri に依存しない（画面用の受け口は lib.rs に書く）。
//
// 保存先のフォルダは、OS のダイアログで選ばれたものだけを、設定ファイルに覚える。
// 画面からは、バックアップの中身とファイル名だけを受け取り、任意のパスは受け取らない。
// ファイル名は決まった形（`mujica-backup-server-<日付>.json`）だけを受け付け、古いものを消すのも、この形のファイルだけ。

use std::{
    fs, io,
    path::{Path, PathBuf},
};

use crate::backup_file;

/// 保存先に残すバックアップの数（新しいものから）
pub const KEEP: usize = 14;
/// 受け付けるバックアップの大きさの上限（サーバーの受け付ける上限と同じ）
pub const MAX_BYTES: usize = 128 * 1024 * 1024;

const PREFIX: &str = "mujica-backup-server-";

/// 自動保存のファイル名として正しいか（`mujica-backup-server-2026-12-09.json` の形。英数字と `-` と `.` だけ）
pub fn valid_name(name: &str) -> bool {
    name.starts_with(PREFIX)
        && name.ends_with(".json")
        && name.len() <= 50
        && name.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'.')
        && !name.contains("..")
}

/// 覚えてある保存先のフォルダ。設定が無い、または、フォルダが無くなっていれば None
pub fn read_folder(config: &Path) -> Option<PathBuf> {
    let text = fs::read_to_string(config).ok()?;
    let folder = PathBuf::from(text.trim());
    (!text.trim().is_empty() && folder.is_dir()).then_some(folder)
}

/// 保存先のフォルダを覚える
pub fn write_folder(config: &Path, folder: &Path) -> io::Result<()> {
    if let Some(parent) = config.parent() {
        fs::create_dir_all(parent)?;
    }
    let text = folder.to_str().ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "フォルダの名前を読み取れません"))?;
    backup_file::save(config, text.as_bytes())
}

/// 保存先を忘れる（自動保存をやめる）。保存済みのバックアップは、消さない
pub fn clear_folder(config: &Path) -> io::Result<()> {
    match fs::remove_file(config) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

/// バックアップを、保存先に置き、古いものを消す。名前が正しくない、大きすぎる、フォルダが無いときは、何もせずにエラー
pub fn save(folder: &Path, name: &str, bytes: &[u8]) -> Result<(), String> {
    if !valid_name(name) {
        return Err("バックアップのファイル名が正しくありません".into());
    }
    if bytes.len() > MAX_BYTES {
        return Err("保存できるバックアップの大きさは 128 MiB までです".into());
    }
    if !folder.is_dir() {
        return Err("保存先のフォルダが見つかりません。保存先を選び直してください".into());
    }
    backup_file::save(&folder.join(name), bytes).map_err(|e| format!("バックアップを保存できませんでした: {e}"))?;
    prune(folder, KEEP);
    Ok(())
}

/// 決まった形の名前のファイルだけを対象に、新しいほうから keep 件を残して、古いものを消す
fn prune(folder: &Path, keep: usize) {
    let Ok(entries) = fs::read_dir(folder) else { return };
    let mut names: Vec<String> = entries
        .filter_map(Result::ok)
        .filter(|entry| entry.metadata().is_ok_and(|m| m.is_file()))
        .filter_map(|entry| entry.file_name().to_str().map(str::to_owned))
        .filter(|name| valid_name(name))
        .collect();
    names.sort_by(|a, b| b.cmp(a));
    for old in names.into_iter().skip(keep) {
        let _ = fs::remove_file(folder.join(old));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 決まった形の名前だけ受け付ける() {
        assert!(valid_name("mujica-backup-server-2026-12-09.json"));
        for bad in ["", "../mujica-backup-server-x.json", "mujica-backup-server-a/b.json", "mujica-backup-2026-12-09.json", "mujica-backup-server-x.txt", "mujica-backup-server-..x.json"] {
            assert!(!valid_name(bad), "{bad}");
        }
        assert!(!valid_name(&format!("{PREFIX}{}.json", "x".repeat(40))));
    }

    #[test]
    fn 保存先を覚え_忘れ_無くなったフォルダは無いものとして扱う() {
        let dir = tempfile::tempdir().unwrap();
        let config = dir.path().join("config").join("folder.txt");
        let target = dir.path().join("backups");
        fs::create_dir(&target).unwrap();
        assert_eq!(read_folder(&config), None);
        write_folder(&config, &target).unwrap();
        assert_eq!(read_folder(&config), Some(target.clone()));
        fs::remove_dir(&target).unwrap();
        assert_eq!(read_folder(&config), None, "フォルダが無くなっていれば、無いものとして扱う");
        write_folder(&config, dir.path()).unwrap();
        clear_folder(&config).unwrap();
        assert_eq!(read_folder(&config), None);
        clear_folder(&config).unwrap(); // 無くてもエラーにしない
    }

    #[test]
    fn 保存して_新しい_14_件だけを残し_関係ないファイルには触れない() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("memo.txt"), "関係ない").unwrap();
        fs::write(dir.path().join("mujica-backup-2020-01-01.json"), "端末のバックアップ").unwrap();
        for day in 1..=20 {
            save(dir.path(), &format!("mujica-backup-server-2026-11-{day:02}.json"), b"{}").unwrap();
        }
        let mut names: Vec<String> =
            fs::read_dir(dir.path()).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).filter(|n| valid_name(n)).collect();
        names.sort();
        assert_eq!(names.len(), KEEP);
        assert_eq!(names.first().unwrap(), "mujica-backup-server-2026-11-07.json");
        assert_eq!(names.last().unwrap(), "mujica-backup-server-2026-11-20.json");
        assert!(dir.path().join("memo.txt").exists());
        assert!(dir.path().join("mujica-backup-2020-01-01.json").exists(), "端末のバックアップは消さない");
        // 同じ日の保存は、置き換える
        save(dir.path(), "mujica-backup-server-2026-11-20.json", b"new").unwrap();
        assert_eq!(fs::read(dir.path().join("mujica-backup-server-2026-11-20.json")).unwrap(), b"new");
    }

    #[test]
    fn 正しくないものは何も書かずに断る() {
        let dir = tempfile::tempdir().unwrap();
        assert!(save(dir.path(), "../evil.json", b"x").is_err());
        assert!(save(dir.path(), "mujica-backup-server-x.json", &vec![0; MAX_BYTES + 1]).is_err());
        assert!(save(&dir.path().join("missing"), "mujica-backup-server-x.json", b"x").is_err());
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 0);
    }
}
