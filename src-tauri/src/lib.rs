// アプリの中核（Rust）エントリポイント。
// 画面(React)から呼ばれるコマンドは、ここに追加していく。

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        // コマンドを追加したら、ここの配列に登録する
        .invoke_handler(tauri::generate_handler![])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
