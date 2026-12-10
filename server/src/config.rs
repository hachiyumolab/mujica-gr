use std::path::PathBuf;

pub struct Config {
    pub bind_address: String,
    pub database_path: PathBuf,
    /// 音楽が入っているフォルダ（サーバー機のフォルダ）。`MUJICA_MUSIC_DIR`
    pub music_dir: PathBuf,
    /// アップロードした曲を振り分ける先（音楽フォルダからの相対パス）。`MUJICA_UPLOAD_DIR`。指定が無ければ直下
    pub upload_dir: String,
    /// スマホのホーム画面に入れる画面（PWA）を置いたフォルダ。指定があれば API と同じ配信元で配る
    pub pwa_dir: Option<PathBuf>,
    /// 曲の解析を、サーバーが裏で前もって行うか（`MUJICA_ANALYZE=off` で止められる。既定は行う）
    pub analyze_in_background: bool,
    /// 音楽フォルダのファイルの変更を見張って、変わった曲を自動で読み直すか（`MUJICA_WATCH=off` で止められる。既定は行う）
    pub watch_files: bool,
    /// サーバーのバックアップを、1 日に 1 回、DB と同じ場所の backups に残すか（`MUJICA_BACKUP=off` で止められる。既定は行う）
    pub daily_backup: bool,
    /// 残すバックアップの数（`MUJICA_BACKUP_KEEP`。既定は 7）
    pub backup_keep: usize,
}

impl Config {
    pub fn from_env() -> Self {
        Self {
            // 外部端末から使う場合は、LAN 全体でなく Tailscale IP を明示して bind する。
            bind_address: std::env::var("MUJICA_BIND")
                .unwrap_or_else(|_| "127.0.0.1:3920".to_owned()),
            database_path: std::env::var_os("MUJICA_DATABASE_PATH")
                .map(PathBuf::from)
                .unwrap_or_else(|| PathBuf::from("./data/mujica.sqlite3")),
            music_dir: std::env::var_os("MUJICA_MUSIC_DIR")
                .filter(|dir| !dir.is_empty())
                .map(PathBuf::from)
                .unwrap_or_else(|| PathBuf::from("./music")),
            upload_dir: std::env::var("MUJICA_UPLOAD_DIR").unwrap_or_default(),
            pwa_dir: std::env::var_os("MUJICA_PWA_DIR")
                .filter(|dir| !dir.is_empty())
                .map(PathBuf::from),
            analyze_in_background: !matches!(
                std::env::var("MUJICA_ANALYZE").ok().as_deref().map(str::to_ascii_lowercase).as_deref(),
                Some("off" | "0" | "false" | "no")
            ),
            watch_files: !matches!(
                std::env::var("MUJICA_WATCH").ok().as_deref().map(str::to_ascii_lowercase).as_deref(),
                Some("off" | "0" | "false" | "no")
            ),
            daily_backup: !matches!(
                std::env::var("MUJICA_BACKUP").ok().as_deref().map(str::to_ascii_lowercase).as_deref(),
                Some("off" | "0" | "false" | "no")
            ),
            backup_keep: std::env::var("MUJICA_BACKUP_KEEP").ok().and_then(|v| v.parse().ok()).filter(|n| *n >= 1).unwrap_or(7),
        }
    }
}
