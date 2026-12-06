// 名前を変える前（Mujic@ GR の時代）のデータの引き継ぎ。
// アプリの識別子を com.hachiyumolab.mujica-gr から com.hachiyumolab.mujica に変えたので、保存先のフォルダが変わる。
// 新しい保存先にまだ何も無いときだけ、古い保存先の中身（端末のライブラリ・オフラインの曲・取り込み中のファイル）を一度だけコピーする。
// 古い保存先は消さない（戻せるように残す）。コピーに失敗しても、アプリは新しい保存先で普通に始まる。
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

/// 変える前の識別子（保存先のフォルダ名）
pub const LEGACY_IDENTIFIER: &str = "com.hachiyumolab.mujica-gr";

/// 新しい保存先 `current` の隣にある、古い保存先
pub fn legacy_dir(current: &Path) -> Option<PathBuf> {
    Some(current.parent()?.join(LEGACY_IDENTIFIER))
}

/// 引き継ぎが要るか：古い保存先があり、新しい保存先が無いか空であること
fn needs_migration(current: &Path, legacy: &Path) -> bool {
    if !legacy.is_dir() {
        return false;
    }
    match fs::read_dir(current) {
        Ok(mut entries) => entries.next().is_none(),
        Err(_) => !current.exists(),
    }
}

fn copy_dir(from: &Path, to: &Path) -> io::Result<u64> {
    fs::create_dir_all(to)?;
    let mut files = 0;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let target = to.join(entry.file_name());
        // シンボリックリンクは辿らない（保存先の外のものをコピーしないため）
        let kind = entry.file_type()?;
        if kind.is_dir() {
            files += copy_dir(&entry.path(), &target)?;
        } else if kind.is_file() {
            fs::copy(entry.path(), &target)?;
            files += 1;
        }
    }
    Ok(files)
}

/// 古い保存先から新しい保存先へコピーする。コピーしたファイルの数を返す（引き継ぎが要らなければ 0）
pub fn migrate(current: &Path, legacy: &Path) -> io::Result<u64> {
    if !needs_migration(current, legacy) {
        return Ok(0);
    }
    // 途中で止まっても、次の起動で空の保存先から作り直せるように、いったん別の名前で作ってから置き換える
    let staging = current.with_extension("migrating");
    if staging.exists() {
        fs::remove_dir_all(&staging)?;
    }
    let files = copy_dir(legacy, &staging)?;
    if current.exists() {
        fs::remove_dir(current)?; // 空のフォルダだけ消す（中身があれば失敗して、何も壊さない）
    }
    fs::rename(&staging, current)?;
    Ok(files)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn legacy_with_data(root: &Path) -> PathBuf {
        let legacy = root.join(LEGACY_IDENTIFIER);
        fs::create_dir_all(legacy.join("offline")).unwrap();
        fs::write(legacy.join("library.sqlite"), b"db").unwrap();
        fs::write(legacy.join("offline").join("a.flac"), b"audio").unwrap();
        legacy
    }

    #[test]
    fn 古い保存先の中身を新しい保存先へコピーし_古いほうは残す() {
        let root = tempfile::tempdir().unwrap();
        let legacy = legacy_with_data(root.path());
        let current = root.path().join("com.hachiyumolab.mujica");
        assert_eq!(migrate(&current, &legacy).unwrap(), 2);
        assert_eq!(fs::read(current.join("library.sqlite")).unwrap(), b"db");
        assert_eq!(fs::read(current.join("offline").join("a.flac")).unwrap(), b"audio");
        assert!(legacy.join("library.sqlite").exists(), "古い保存先は残す");
        assert!(!current.with_extension("migrating").exists());
    }

    #[test]
    fn 新しい保存先に何かあれば上書きしない() {
        let root = tempfile::tempdir().unwrap();
        let legacy = legacy_with_data(root.path());
        let current = root.path().join("com.hachiyumolab.mujica");
        fs::create_dir_all(&current).unwrap();
        fs::write(current.join("library.sqlite"), b"new").unwrap();
        assert_eq!(migrate(&current, &legacy).unwrap(), 0);
        assert_eq!(fs::read(current.join("library.sqlite")).unwrap(), b"new");
    }

    #[test]
    fn 空の保存先には引き継ぎ_古い保存先が無ければ何もしない() {
        let root = tempfile::tempdir().unwrap();
        let current = root.path().join("com.hachiyumolab.mujica");
        assert_eq!(migrate(&current, &root.path().join(LEGACY_IDENTIFIER)).unwrap(), 0);
        assert!(!current.exists());
        let legacy = legacy_with_data(root.path());
        fs::create_dir_all(&current).unwrap(); // 空のフォルダ（アプリが先に作っていた場合）
        assert_eq!(migrate(&current, &legacy).unwrap(), 2);
        assert!(current.join("library.sqlite").exists());
    }

    #[test]
    fn 二度目は何もしない() {
        let root = tempfile::tempdir().unwrap();
        let legacy = legacy_with_data(root.path());
        let current = root.path().join("com.hachiyumolab.mujica");
        migrate(&current, &legacy).unwrap();
        assert_eq!(migrate(&current, &legacy).unwrap(), 0);
    }
}
