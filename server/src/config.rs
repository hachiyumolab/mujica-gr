use std::path::PathBuf;

pub struct Config {
    pub bind_address: String,
    pub database_path: PathBuf,
    pub qi_drive_url: String,
    /// スマホのホーム画面に入れる画面（PWA）を置いたフォルダ。指定があれば API と同じ配信元で配る
    pub pwa_dir: Option<PathBuf>,
    /// 曲の解析を、サーバーが裏で前もって行うか（`MUJICA_ANALYZE=off` で止められる。既定は行う）
    pub analyze_in_background: bool,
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
            qi_drive_url: std::env::var("QI_DRIVE_URL")
                .unwrap_or_else(|_| "http://127.0.0.1:9191".to_owned()),
            pwa_dir: std::env::var_os("MUJICA_PWA_DIR")
                .filter(|dir| !dir.is_empty())
                .map(PathBuf::from),
            analyze_in_background: !matches!(
                std::env::var("MUJICA_ANALYZE").ok().as_deref().map(str::to_ascii_lowercase).as_deref(),
                Some("off" | "0" | "false" | "no")
            ),
        }
    }
}
