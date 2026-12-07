// 旧版の保存先に端末の音楽データがあれば、その場所を引き続き使う。
// DB の絶対パスを保つため、ファイルの移動やコピーは行わない。
use std::io;
use std::path::{Path, PathBuf};

const LEGACY_IDENTIFIER: &str = "com.hachiyumolab.mujica-gr";

// 新版で作った音楽データがあれば優先し、両方の保存先を混ぜない。
fn has_music_data(dir: &Path) -> io::Result<bool> {
    for name in ["library.sqlite", "offline", "incoming"] {
        if dir.join(name).try_exists()? {
            return Ok(true);
        }
    }
    Ok(false)
}

pub fn data_dir(current: &Path) -> io::Result<PathBuf> {
    if has_music_data(current)? {
        return Ok(current.to_path_buf());
    }
    if let Some(parent) = current.parent() {
        let legacy = parent.join(LEGACY_IDENTIFIER);
        if has_music_data(&legacy)? {
            return Ok(legacy);
        }
    }
    Ok(current.to_path_buf())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn 旧版の音楽データがあれば元の場所を使う() {
        let root = tempfile::tempdir().unwrap();
        let current = root.path().join("com.hachiyumolab.mujica");
        let old = root.path().join(LEGACY_IDENTIFIER);
        fs::create_dir_all(old.join("offline")).unwrap();
        fs::write(old.join("library.sqlite"), b"library").unwrap();
        assert_eq!(data_dir(&current).unwrap(), old);
        assert_eq!(fs::read(old.join("library.sqlite")).unwrap(), b"library");
        assert!(!current.exists());
    }

    #[test]
    fn 新版に音楽データがあればそちらを使う() {
        let root = tempfile::tempdir().unwrap();
        let current = root.path().join("com.hachiyumolab.mujica");
        let old = root.path().join(LEGACY_IDENTIFIER);
        fs::create_dir_all(&current).unwrap();
        fs::create_dir_all(&old).unwrap();
        fs::write(current.join("library.sqlite"), b"new").unwrap();
        fs::write(old.join("library.sqlite"), b"old").unwrap();
        assert_eq!(data_dir(&current).unwrap(), current);
    }

    #[test]
    fn 旧版に音楽データがなければ新版の場所を使う() {
        let root = tempfile::tempdir().unwrap();
        let current = root.path().join("com.hachiyumolab.mujica");
        let old = root.path().join(LEGACY_IDENTIFIER);
        fs::create_dir_all(&old).unwrap();
        assert_eq!(data_dir(&current).unwrap(), current);
    }

    #[test]
    fn 新版の空フォルダだけでは旧版のデータを隠さない() {
        let root = tempfile::tempdir().unwrap();
        let current = root.path().join("com.hachiyumolab.mujica");
        let old = root.path().join(LEGACY_IDENTIFIER);
        fs::create_dir_all(&current).unwrap();
        fs::create_dir_all(old.join("incoming")).unwrap();
        assert_eq!(data_dir(&current).unwrap(), old);
    }
}
