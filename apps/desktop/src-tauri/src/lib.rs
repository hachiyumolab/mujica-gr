// アプリの中核（Rust）エントリポイント。
// 画面(React)から呼ばれるコマンドは、ここに追加していく。

// Mujica API との通信（webview から直接呼ぶと CORS で弾かれるため、ここを経由する）
mod mujica;

// 疎通確認：Mujica API のヘルスチェック
#[tauri::command]
async fn mujica_health(base_url: String) -> Result<serde_json::Value, String> {
    mujica::health(&base_url).await
}

// Qi Drive のフォルダ一覧（Mujica API 経由）
#[tauri::command]
async fn mujica_list_folder(base_url: String, path: String) -> Result<serde_json::Value, String> {
    mujica::list_folder(&base_url, &path).await
}

// ライブラリの曲一覧（検索語と件数・位置を指定。Mujica API 経由）
#[tauri::command]
async fn mujica_list_tracks(
    base_url: String,
    q: String,
    limit: u32,
    offset: u64,
) -> Result<serde_json::Value, String> {
    mujica::list_tracks(&base_url, &q, limit, offset).await
}

// プレイリストの一覧（Mujica API 経由）
#[tauri::command]
async fn mujica_list_playlists(base_url: String) -> Result<serde_json::Value, String> {
    mujica::list_playlists(&base_url).await
}

// プレイリストを作る（Mujica API 経由）
#[tauri::command]
async fn mujica_create_playlist(base_url: String, name: String) -> Result<serde_json::Value, String> {
    mujica::create_playlist(&base_url, &name).await
}

// プレイリストの曲を、指定の並びに置き換える（Mujica API 経由）
#[tauri::command]
async fn mujica_set_playlist_tracks(
    base_url: String,
    id: String,
    track_ids: Vec<String>,
) -> Result<serde_json::Value, String> {
    mujica::replace_playlist_tracks(&base_url, &id, &track_ids).await
}

// プレイリストの名前を変える（Mujica API 経由）
#[tauri::command]
async fn mujica_rename_playlist(
    base_url: String,
    id: String,
    name: String,
) -> Result<serde_json::Value, String> {
    mujica::rename_playlist(&base_url, &id, &name).await
}

// 曲をライブラリから外す（Mujica API 経由。Qi Drive の実ファイルは消えない）
#[tauri::command]
async fn mujica_remove_track(base_url: String, id: String) -> Result<serde_json::Value, String> {
    mujica::remove_track(&base_url, &id).await
}

// 曲のタグを Qi Drive から読み直す（Mujica API 経由）
#[tauri::command]
async fn mujica_rescan_track(base_url: String, id: String) -> Result<serde_json::Value, String> {
    mujica::rescan_track(&base_url, &id).await
}

// 参照切れの曲の移動先の候補（Mujica API 経由）
#[tauri::command]
async fn mujica_relink_candidates(base_url: String, id: String) -> Result<serde_json::Value, String> {
    mujica::relink_candidates(&base_url, &id).await
}

// 曲の参照先を移動先に直す（Mujica API 経由。曲 ID は変わらない）
#[tauri::command]
async fn mujica_relink_track(
    base_url: String,
    id: String,
    path: String,
) -> Result<serde_json::Value, String> {
    mujica::relink_track(&base_url, &id, &path).await
}

// プレイリストを削除する（Mujica API 経由）
#[tauri::command]
async fn mujica_delete_playlist(base_url: String, id: String) -> Result<serde_json::Value, String> {
    mujica::delete_playlist(&base_url, &id).await
}

// 曲をライブラリに登録する（Mujica API 経由。Qi Drive からタグを読む）
#[tauri::command]
async fn mujica_register_track(base_url: String, path: String) -> Result<serde_json::Value, String> {
    mujica::register_track(&base_url, &path).await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        // コマンドを追加したら、ここの配列に登録する
        .invoke_handler(tauri::generate_handler![
            mujica_health,
            mujica_list_folder,
            mujica_list_tracks,
            mujica_list_playlists,
            mujica_create_playlist,
            mujica_set_playlist_tracks,
            mujica_rename_playlist,
            mujica_delete_playlist,
            mujica_remove_track,
            mujica_rescan_track,
            mujica_relink_candidates,
            mujica_relink_track,
            mujica_register_track
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
