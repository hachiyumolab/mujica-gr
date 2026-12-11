// アプリの中核（Rust）エントリポイント。
// 画面(React)から呼ばれるコマンドは、ここに追加していく。

// Mujica API との通信（webview から直接呼ぶと CORS で弾かれるため、ここを経由する）
mod mujica;

// 端末だけで動くライブラリ（F17。サーバーに接続しない）
mod local;
mod backup_file;
mod auto_backup;
mod legacy;

#[cfg(target_os = "macos")]
mod trackpad;
mod window_presence;

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use tauri::{Emitter, Manager};

// 一括ダウンロードの中止の合図。画面の「中止」で立て、次の一括ダウンロードを始めるときに下ろす
// （一括ダウンロードは、同時に 1 つしか動かさないので、合図は 1 つで足りる）
#[derive(Default)]
struct DownloadCancel(AtomicBool);

// 起動時に保存場所を決め、全コマンドで同じ場所を使う。
struct DataDirectory(std::path::PathBuf);

// WebView で音声を計測できるよう、音声の本文だけをバイナリで渡す。
#[tauri::command]
async fn mujica_audio_for_analysis(base_url: String, id: String) -> Result<tauri::ipc::Response, String> {
    mujica::audio_for_analysis(&base_url, &id).await.map(tauri::ipc::Response::new)
}

// 置いてある曲の解析結果を読む（まだ無ければ null）
#[tauri::command]
async fn mujica_stored_analysis(base_url: String, id: String, version: u32) -> Result<Option<String>, String> {
    mujica::stored_analysis(&base_url, &id, version).await
}

// 曲の解析結果をサーバーに置く（ほかの端末や次の再生で、曲を読み直さずに使えるように）
#[tauri::command]
async fn mujica_store_analysis(base_url: String, id: String, version: u32, body: String) -> Result<(), String> {
    mujica::store_analysis(&base_url, &id, version, body).await
}

// 保存した曲と一緒に、解析結果を端末に置く（電波が無くても、光の演出とつなぎを始められるように）
#[tauri::command]
fn mujica_keep_analysis(app: tauri::AppHandle, id: String, version: u32, body: String) -> Result<(), String> {
    let dir = offline_dir(&app)?;
    mujica::keep_analysis(&dir, &id, version, &body)
}

// 端末に置いた解析結果を読む（無ければ None）
#[tauri::command]
fn mujica_kept_analysis(app: tauri::AppHandle, id: String, version: u32) -> Result<Option<String>, String> {
    let dir = offline_dir(&app)?;
    mujica::kept_analysis(&dir, &id, version)
}

// D.P.G.K.モードの演出の色を測るため、ジャケット画像の中身を渡す（画面からは CORS で画素を読めないため）
#[tauri::command]
async fn mujica_cover_for_palette(base_url: String, id: String) -> Result<tauri::ipc::Response, String> {
    mujica::cover_for_palette(&base_url, &id).await.map(tauri::ipc::Response::new)
}

// オフライン保存・取り込み済み音源は、プレーヤーが再生を許可された同じ範囲だけを読む。
#[tauri::command]
async fn local_audio_for_analysis(app: tauri::AppHandle, path: String) -> Result<tauri::ipc::Response, String> {
    use std::io::Read;

    let path = std::path::PathBuf::from(path);
    if !app.asset_protocol_scope().is_allowed(&path) {
        return Err("計測を許可されていない音声です".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let limit = mujica::AUDIO_ANALYSIS_MAX_BYTES as u64;
        let file = std::fs::File::open(&path).map_err(|error| format!("音声を開けません: {error}"))?;
        let metadata = file.metadata().map_err(|error| format!("音声の大きさを調べられません: {error}"))?;
        if !metadata.is_file() || metadata.len() > limit {
            return Err("計測できない音声ファイルです".into());
        }
        let mut data = Vec::new();
        file.take(limit + 1).read_to_end(&mut data).map_err(|error| format!("音声を読めません: {error}"))?;
        if data.len() > mujica::AUDIO_ANALYSIS_MAX_BYTES {
            return Err("計測用の音声が大きすぎます".into());
        }
        Ok(tauri::ipc::Response::new(data))
    }).await.map_err(|error| format!("音声の読み込みが中断されました: {error}"))?
}

// ダウンロードの進み具合（画面へ送る知らせ。total は、サーバーが大きさを教えないときは None）
#[derive(Clone, serde::Serialize)]
struct DownloadProgress {
    id: String,
    received: u64,
    total: Option<u64>,
}

// 進み具合の知らせを送る間隔（細かく送りすぎると、画面の描き直しが重くなる）
const PROGRESS_INTERVAL: Duration = Duration::from_millis(120);

// 端末のライブラリの DB（アプリのデータフォルダの中の library.sqlite）
fn library_db(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    Ok(app.state::<DataDirectory>().0.join("library.sqlite"))
}

// 端末の曲のコピーを置くフォルダ
fn local_music_dir(app: &tauri::AppHandle) -> std::path::PathBuf {
    app.state::<DataDirectory>().0.join("music")
}

// 端末の音声ファイルを取り込む（アプリ専用のフォルダにコピーする。同じ内容は増えない）。取り込めた曲の一覧を返す。
#[tauri::command]
async fn local_import_files(
    app: tauri::AppHandle,
    paths: Vec<String>,
) -> Result<Vec<local::LocalTrack>, String> {
    let db = library_db(&app)?;
    let music = local_music_dir(&app);
    // 取り込んだファイルを webview で再生できるように、asset protocol の許可に加える
    let scope = app.asset_protocol_scope().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let connection = local::open(&db)?;
        let mut imported = Vec::new();
        let mut failures = Vec::new();
        for path in paths {
            let source = std::path::Path::new(&path);
            let added = std::fs::read(source)
                .map_err(|e| format!("ファイルを読めません: {e}"))
                .and_then(|data| {
                    let name = source.file_name().and_then(|n| n.to_str()).ok_or("ファイル名を読めません")?;
                    local::add_copy(&connection, &music, name, &data)
                });
            match added {
                Ok(track) => {
                    let _ = scope.allow_file(&track.path);
                    imported.push(track);
                }
                Err(e) => failures.push(format!("{path}：{e}")),
            }
        }
        if !failures.is_empty() && imported.is_empty() {
            return Err(failures.join("／"));
        }
        Ok(imported)
    })
    .await
    .map_err(|e| format!("取り込みが中断されました: {e}"))?
}

// 画面に落とした音声ファイルを 1 曲追加する。中身はそのまま本文で受け取り、ファイル名はヘッダーで受け取る
#[tauri::command]
async fn local_add_file(app: tauri::AppHandle, request: tauri::ipc::Request<'_>) -> Result<local::LocalTrack, String> {
    let name = request
        .headers()
        .get("x-file-name")
        .and_then(|value| value.to_str().ok())
        .map(percent_decode)
        .ok_or("ファイル名がありません")?;
    let tauri::ipc::InvokeBody::Raw(data) = request.body() else {
        return Err("音声を受け取れません".to_string());
    };
    let data = data.clone();
    let db = library_db(&app)?;
    let music = local_music_dir(&app);
    let scope = app.asset_protocol_scope().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let track = local::add_copy(&local::open(&db)?, &music, &name, &data)?;
        let _ = scope.allow_file(&track.path);
        Ok(track)
    })
    .await
    .map_err(|e| format!("取り込みが中断されました: {e}"))?
}

// `%E3%81%82` の形を元の文字に戻す（ヘッダーには ASCII しか書けないため）
fn percent_decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let hex = (bytes[i] == b'%')
            .then(|| text.get(i + 1..i + 3))
            .flatten()
            .and_then(|pair| u8::from_str_radix(pair, 16).ok());
        match hex {
            Some(byte) => {
                out.push(byte);
                i += 3;
            }
            None => {
                out.push(bytes[i]);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

// 曲を端末のライブラリから削除する（アプリ専用のフォルダのコピーも消す。元のファイルは消さない）
#[tauri::command]
async fn local_remove_track(app: tauri::AppHandle, id: String) -> Result<(), String> {
    let db = library_db(&app)?;
    let managed = vec![local_music_dir(&app), app.state::<DataDirectory>().0.join("incoming")];
    tauri::async_runtime::spawn_blocking(move || local::remove_track(&local::open(&db)?, &managed, &id))
        .await
        .map_err(|e| format!("削除が中断されました: {e}"))?
}

// 端末のライブラリの曲一覧（検索語つき）
#[tauri::command]
async fn local_list_tracks(app: tauri::AppHandle, q: String) -> Result<Vec<local::LocalTrack>, String> {
    let db = library_db(&app)?;
    // 再起動のあとでも再生できるように、一覧に出す曲の場所を許可し直す
    let scope = app.asset_protocol_scope().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let connection = local::open(&db)?;
        let tracks = local::list_tracks(&connection, &q)?;
        for track in &tracks {
            let _ = scope.allow_file(&track.path);
        }
        Ok(tracks)
    })
    .await
    .map_err(|e| format!("曲一覧が中断されました: {e}"))?
}

// 端末のプレイリスト（一覧・作成・曲の並べ替え）
#[tauri::command]
async fn local_list_playlists(app: tauri::AppHandle) -> Result<Vec<local::LocalPlaylist>, String> {
    let db = library_db(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let connection = local::open(&db)?;
        local::list_playlists(&connection)
    })
    .await
    .map_err(|e| format!("プレイリストが中断されました: {e}"))?
}

#[tauri::command]
async fn local_create_playlist(
    app: tauri::AppHandle,
    name: String,
    track_ids: Option<Vec<String>>,
) -> Result<local::LocalPlaylist, String> {
    let db = library_db(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let connection = local::open(&db)?;
        local::create_playlist(&connection, &name, &track_ids.unwrap_or_default())
    })
    .await
    .map_err(|e| format!("プレイリストの作成が中断されました: {e}"))?
}

// 端末のプレイリストに対する編集は、サーバーに送らない。
#[tauri::command]
async fn local_rename_playlist(app: tauri::AppHandle, id: String, name: String) -> Result<(), String> {
    let db = library_db(&app)?;
    tauri::async_runtime::spawn_blocking(move || local::rename_playlist(&local::open(&db)?, &id, &name))
        .await.map_err(|e| format!("名前の変更が中断されました: {e}"))?
}

#[tauri::command]
async fn local_delete_playlist(app: tauri::AppHandle, id: String) -> Result<(), String> {
    let db = library_db(&app)?;
    tauri::async_runtime::spawn_blocking(move || local::delete_playlist(&local::open(&db)?, &id))
        .await.map_err(|e| format!("削除が中断されました: {e}"))?
}

// サーバーの曲を端末に取り込む。音声を端末に保存し、内容のハッシュがサーバーの記録どおりかを確かめてから登録する。
// 一致しなければ保存したファイルを消して失敗にする。同じ内容が端末に既にあれば、増やさず既存の曲を返す。
#[tauri::command]
async fn local_import_from_server(
    app: tauri::AppHandle,
    base_url: String,
    id: String,
    content_hash: String,
) -> Result<local::LocalTrack, String> {
    let db = library_db(&app)?;
    let incoming = app.state::<DataDirectory>().0.join("incoming");
    let saved = mujica::download_track(&base_url, &id, &incoming).await?;
    let scope = app.asset_protocol_scope().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let actual = local::content_hash(&saved)?;
        if actual != content_hash {
            let _ = std::fs::remove_file(&saved);
            return Err("受け取った音声の内容が、サーバーの記録と一致しませんでした".to_string());
        }
        let connection = local::open(&db)?;
        let track = local::import_file(&connection, &saved)?;
        if track.path != saved.to_string_lossy() {
            // 同じ内容が端末に既にある。新しく保存したほうは残さない
            let _ = std::fs::remove_file(&saved);
        } else {
            let _ = scope.allow_file(&saved);
        }
        Ok(track)
    })
    .await
    .map_err(|e| format!("取り込みが中断されました: {e}"))?
}

// サーバーの同じプレイリストに合わせる（名前・曲・日時を書き換え、サーバーの ID とつなぐ）
#[tauri::command]
async fn local_set_playlist_sync(
    app: tauri::AppHandle,
    id: String,
    remote_id: String,
    name: String,
    track_ids: Vec<String>,
    updated_at: String,
) -> Result<(), String> {
    let db = library_db(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let connection = local::open(&db)?;
        local::set_playlist_from_sync(&connection, &id, &remote_id, &name, &track_ids, &updated_at)
    })
    .await
    .map_err(|e| format!("プレイリストの同期が中断されました: {e}"))?
}

#[tauri::command]
async fn local_set_playlist_tracks(
    app: tauri::AppHandle,
    id: String,
    track_ids: Vec<String>,
) -> Result<(), String> {
    let db = library_db(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let connection = local::open(&db)?;
        local::set_playlist_tracks(&connection, &id, &track_ids)
    })
    .await
    .map_err(|e| format!("プレイリストの保存が中断されました: {e}"))?
}

// 端末の保存先（アプリのデータフォルダの中の offline。オフラインで聴く曲をここに置く）
fn offline_dir(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    Ok(app.state::<DataDirectory>().0.join("offline"))
}

// 曲を端末に保存する（保存したファイルのパスを返す）。
// 読んでいる途中の進み具合を "mujica-download-progress" の知らせで画面へ送り、中止の合図が立ったら途中でやめる
#[tauri::command]
async fn mujica_download_track(
    app: tauri::AppHandle,
    cancel: tauri::State<'_, DownloadCancel>,
    base_url: String,
    id: String,
    quality: Option<String>, // F25：original・standard・saver（無ければ元の音質）
    origin: Option<String>,  // manual（自分で保存）・smart（スマートダウンロード）。無ければ manual
) -> Result<String, String> {
    let dir = offline_dir(&app)?;
    let quality = quality.unwrap_or_else(|| mujica::QUALITY_ORIGINAL.to_owned());
    let origin = mujica::checked_origin(origin.as_deref().unwrap_or("manual"))?.to_owned();
    // 自動の保存は、一括ダウンロードの「中止」では止めない（中止の合図が残っていても、自動の保存は続けられるように）
    let never = AtomicBool::new(false);
    let cancel_flag = if origin == "smart" { &never } else { &cancel.0 };
    let mut last_sent: Option<Instant> = None;
    let saved = mujica::download_track_with(&base_url, &id, &dir, &quality, cancel_flag, |received, total| {
        let finished = total.is_some_and(|total| received >= total);
        let due = last_sent.map_or(true, |at| at.elapsed() >= PROGRESS_INTERVAL);
        if finished || due {
            last_sent = Some(Instant::now());
            let _ = app.emit("mujica-download-progress", DownloadProgress { id: id.clone(), received, total });
        }
    })
    .await?;
    let saved_at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    mujica::record_offline(&dir, &id, mujica::OfflineMeta { origin, quality: saved.quality, requested: Some(quality), saved_at })?;
    Ok(saved.path.to_string_lossy().into_owned())
}

// 保存した曲の一覧（品質・自分で保存したか自動か・保存した時刻・大きさ）
#[tauri::command]
fn mujica_offline_entries(app: tauri::AppHandle) -> Result<Vec<mujica::OfflineEntry>, String> {
    let dir = offline_dir(&app)?;
    mujica::offline_entries(&dir)
}

// 自動で保存した曲を、自分で保存した曲にする（自動では消されなくなる）。その逆も
#[tauri::command]
fn mujica_set_offline_origin(app: tauri::AppHandle, id: String, origin: String) -> Result<(), String> {
    mujica::checked_id(&id)?;
    let dir = offline_dir(&app)?;
    mujica::set_offline_origin(&dir, &id, &origin)
}

// 一括ダウンロードを中止する（今の曲は途中でやめ、残りの曲は始めない）
#[tauri::command]
fn mujica_cancel_downloads(cancel: tauri::State<'_, DownloadCancel>) {
    cancel.0.store(true, Ordering::SeqCst);
}

// 中止の合図を下ろす（新しい一括ダウンロードを始める前に呼ぶ）
#[tauri::command]
fn mujica_reset_download_cancel(cancel: tauri::State<'_, DownloadCancel>) {
    cancel.0.store(false, Ordering::SeqCst);
}

// 端末に保存済みの曲（曲 ID → ファイルのパス）
#[tauri::command]
fn mujica_offline_files(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    let dir = offline_dir(&app)?;
    Ok(serde_json::Value::Object(mujica::offline_files(&dir)?))
}

// 端末の保存を消す（Mujica のライブラリや音楽フォルダには影響しない）
#[tauri::command]
fn mujica_delete_offline(app: tauri::AppHandle, id: String) -> Result<(), String> {
    mujica::checked_id(&id)?;
    let dir = offline_dir(&app)?;
    mujica::remove_offline_files(&dir, &id)?;
    mujica::forget_analysis(&dir, &id)?;
    mujica::forget_offline(&dir, &id)
}

// 疎通確認：Mujica API のヘルスチェック
#[tauri::command]
async fn mujica_health(base_url: String) -> Result<serde_json::Value, String> {
    mujica::health(&base_url).await
}

// 音楽フォルダの中のフォルダ一覧（Mujica API 経由）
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

// お気に入り・スター付き・再生の記録の同期（Mujica API 経由）
#[tauri::command]
async fn mujica_sync_listening(base_url: String, body: serde_json::Value) -> Result<serde_json::Value, String> {
    mujica::sync_listening(&base_url, &body).await
}

// ゲームの記録の同期（Mujica API 経由）
#[tauri::command]
async fn mujica_sync_game(base_url: String, body: serde_json::Value) -> Result<serde_json::Value, String> {
    mujica::sync_game(&base_url, &body).await
}

// サーバーのバックアップを書き出す（Mujica API 経由）。JSON の本文を返し、保存は画面が行う
#[tauri::command]
async fn mujica_backup_download(base_url: String, passphrase: Option<String>) -> Result<String, String> {
    mujica::backup_download(&base_url, passphrase.as_deref()).await
}

// サーバーのバックアップを戻す（Mujica API 経由）。dry_run なら、何も書き込まず、結果だけを返す
#[tauri::command]
async fn mujica_backup_restore(base_url: String, json: String, dry_run: bool, passphrase: Option<String>) -> Result<serde_json::Value, String> {
    mujica::backup_restore(&base_url, json, dry_run, passphrase.as_deref()).await
}

// プレイリストの一覧（Mujica API 経由）
#[tauri::command]
async fn mujica_list_playlists(base_url: String) -> Result<serde_json::Value, String> {
    mujica::list_playlists(&base_url).await
}

// サーバーの同期の一覧（曲の内容のハッシュ・プレイリスト）。端末との比べ合わせに使う
#[tauri::command]
async fn mujica_sync_manifest(base_url: String) -> Result<serde_json::Value, String> {
    mujica::sync_manifest(&base_url).await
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

// プレイリストの並び順を変える（Mujica API 経由。ids は上から順に並べた ID）
#[tauri::command]
async fn mujica_reorder_playlists(
    base_url: String,
    ids: Vec<String>,
) -> Result<serde_json::Value, String> {
    mujica::reorder_playlists(&base_url, &ids).await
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

// 曲をライブラリから外す（Mujica API 経由。音楽フォルダの実ファイルは消えない）
#[tauri::command]
async fn mujica_remove_track(base_url: String, id: String) -> Result<serde_json::Value, String> {
    mujica::remove_track(&base_url, &id).await
}

// 曲のタグを音楽フォルダのファイルから読み直す（Mujica API 経由）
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

// フォルダの取り込みを始める（Mujica API 経由。ジョブ ID を返す）
#[tauri::command]
async fn mujica_start_import_job(
    base_url: String,
    path: String,
    rescan: Option<bool>,
) -> Result<serde_json::Value, String> {
    mujica::start_import_job(&base_url, &path, rescan.unwrap_or(false)).await
}

// 取り込みジョブの一覧（Mujica API 経由）
#[tauri::command]
async fn mujica_list_import_jobs(base_url: String) -> Result<serde_json::Value, String> {
    mujica::list_import_jobs(&base_url).await
}

// 取り込みジョブの停止・再開・失敗分の再試行（Mujica API 経由）
#[tauri::command]
async fn mujica_import_job_action(
    base_url: String,
    id: String,
    action: String,
) -> Result<serde_json::Value, String> {
    mujica::import_job_action(&base_url, &id, &action).await
}

// 端末の音声ファイルを、音楽フォルダの `folder` に保存して登録する（Mujica API 経由）。
// local_path は端末のファイルの場所（ファイル選択で得たもの）。ファイル名はその名前を使う。
#[tauri::command]
async fn mujica_upload_file(
    base_url: String,
    folder: String,
    local_path: String,
) -> Result<serde_json::Value, String> {
    let path = std::path::PathBuf::from(&local_path);
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| "ファイル名を読めません".to_string())?
        .to_string();
    let bytes = std::fs::read(&path).map_err(|e| format!("ファイルを読めません: {e}"))?;
    mujica::upload_file(&base_url, &folder, &name, bytes).await
}

// プレイリストを削除する（Mujica API 経由）
#[tauri::command]
async fn mujica_delete_playlist(base_url: String, id: String) -> Result<serde_json::Value, String> {
    mujica::delete_playlist(&base_url, &id).await
}

// 曲をライブラリに登録する（Mujica API 経由。音楽フォルダのファイルからタグを読む）
#[tauri::command]
async fn mujica_register_track(base_url: String, path: String) -> Result<serde_json::Value, String> {
    mujica::register_track(&base_url, &path).await
}

// サーバーのバックアップの自動保存先を覚えておく設定ファイル
fn server_backup_folder_config(app: &tauri::AppHandle) -> std::path::PathBuf {
    app.state::<DataDirectory>().0.join("server_backup_folder.txt")
}

// 自動保存の保存先のフォルダを、OS のダイアログで選ばせて、覚える（選ばなければ None）。
// 保存先は、このダイアログからだけ受け取る。画面から任意のパスを渡せる入口は作らない。
#[tauri::command]
async fn choose_server_backup_folder(app: tauri::AppHandle) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;

    let config = server_backup_folder_config(&app);
    tauri::async_runtime::spawn_blocking(move || {
        let Some(selection) = app.dialog().file().set_title("サーバーのバックアップの保存先").blocking_pick_folder() else {
            return Ok(None);
        };
        let folder = selection.into_path().map_err(|_| "保存先を読み取れません。".to_string())?;
        auto_backup::write_folder(&config, &folder).map_err(|e| format!("保存先を覚えられませんでした。{e}"))?;
        Ok(Some(folder.to_string_lossy().into_owned()))
    })
    .await
    .map_err(|e| format!("保存先の選択が中断されました。{e}"))?
}

// 覚えてある自動保存先のフォルダ（無い、または、フォルダが無くなっていれば None）
#[tauri::command]
fn server_backup_folder(app: tauri::AppHandle) -> Option<String> {
    auto_backup::read_folder(&server_backup_folder_config(&app)).map(|folder| folder.to_string_lossy().into_owned())
}

// 自動保存をやめる。保存済みのバックアップは、消さない
#[tauri::command]
fn clear_server_backup_folder(app: tauri::AppHandle) -> Result<(), String> {
    auto_backup::clear_folder(&server_backup_folder_config(&app)).map_err(|e| format!("自動保存をやめられませんでした。{e}"))
}

// 覚えてある保存先に、サーバーのバックアップを保存する（保存先が無ければ false）。
// 受け取るのは、中身と、決まった形のファイル名だけ。保存先のパスは、画面から受け取らない。
#[tauri::command]
async fn save_server_backup_auto(app: tauri::AppHandle, json: String, name: String) -> Result<bool, String> {
    let Some(folder) = auto_backup::read_folder(&server_backup_folder_config(&app)) else {
        return Ok(false);
    };
    tauri::async_runtime::spawn_blocking(move || auto_backup::save(&folder, &name, json.as_bytes()).map(|_| true))
        .await
        .map_err(|e| format!("バックアップの保存が中断されました。{e}"))?
}

// 保存先は OS のダイアログだけから受け取る。画面から任意のパスを書き換えられる入口は作らない。
#[tauri::command]
async fn save_desktop_backup(app: tauri::AppHandle, json: String, name: String) -> Result<bool, String> {
    use tauri_plugin_dialog::DialogExt;

    if json.len() > 128 * 1024 * 1024 {
        return Err("保存できるバックアップの大きさは 128 MiB までです。".into());
    }
    let name = if name.starts_with("mujica-backup-")
        && name.ends_with(".json")
        && name.len() <= 50
        && name.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'.')
    {
        name
    } else {
        "mujica-backup.json".into()
    };
    tauri::async_runtime::spawn_blocking(move || {
        let Some(selection) = app
            .dialog()
            .file()
            .set_title("Muj¡c@ のバックアップを保存")
            .set_file_name(name)
            .add_filter("Muj¡c@ バックアップ", &["json"])
            .blocking_save_file()
        else {
            return Ok(false);
        };
        let path = selection.into_path().map_err(|_| "保存先を読み取れません。".to_string())?;
        backup_file::save(&path, json.as_bytes())
            .map_err(|e| format!("バックアップを保存できませんでした。{e}"))?;
        Ok(true)
    })
    .await
    .map_err(|e| format!("バックアップの保存が中断されました。{e}"))?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            // 旧版の保存先を使う場合も、保存済みの音声を再生・解析できるようにする。
            let current = app.path().app_data_dir()?;
            let data_dir = legacy::data_dir(&current)?;
            app.asset_protocol_scope().allow_directory(data_dir.join("offline"), true)?;
            app.manage(DataDirectory(data_dir));
            #[cfg(target_os = "macos")]
            if let Some(webview) = app.get_webview_window("main") {
                trackpad::install(webview);
            }
            // 窓が最小化・ほかの仮想デスクトップにあるかを見張り、D.P.G.K.モードの描画を休ませる
            window_presence::watch(app.handle());
            Ok(())
        })
        .plugin(tauri_plugin_opener::init())
        // ファイル選択（端末のファイルをアップロードするため）
        .plugin(tauri_plugin_dialog::init())
        // アプリの中からの更新（GitHub のリリースを受け取り、入れ替えて再起動する）
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        // 一括ダウンロードの中止の合図（コマンドから State として受け取る）
        .manage(DownloadCancel::default())
        // コマンドを追加したら、ここの配列に登録する
        .invoke_handler(tauri::generate_handler![
            mujica_health,
            mujica_list_folder,
            mujica_list_tracks,
            mujica_list_playlists,
            mujica_sync_manifest,
            mujica_sync_listening,
            mujica_sync_game,
            mujica_backup_download,
            mujica_backup_restore,
            mujica_create_playlist,
            mujica_set_playlist_tracks,
            mujica_rename_playlist,
            mujica_reorder_playlists,
            mujica_delete_playlist,
            mujica_remove_track,
            mujica_rescan_track,
            mujica_relink_candidates,
            mujica_relink_track,
            mujica_start_import_job,
            mujica_list_import_jobs,
            mujica_import_job_action,
            mujica_download_track,
            mujica_audio_for_analysis,
            mujica_stored_analysis,
            mujica_store_analysis,
            mujica_keep_analysis,
            mujica_kept_analysis,
            mujica_cover_for_palette,
            local_audio_for_analysis,
            mujica_cancel_downloads,
            mujica_reset_download_cancel,
            mujica_offline_files,
            mujica_offline_entries,
            mujica_set_offline_origin,
            mujica_delete_offline,
            local_import_files,
            local_list_tracks,
            local_list_playlists,
            local_create_playlist,
            local_rename_playlist,
            local_delete_playlist,
            local_add_file,
            local_remove_track,
            local_set_playlist_tracks,
            local_import_from_server,
            local_set_playlist_sync,
            mujica_upload_file,
            mujica_register_track,
            save_desktop_backup,
            choose_server_backup_folder,
            server_backup_folder,
            clear_server_backup_folder,
            save_server_backup_auto
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
