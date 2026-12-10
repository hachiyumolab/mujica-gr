// Mujica API の窓口。デスクトップは Rust 経由、PWA は同じ配信元へ直接つなぐ。
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { IS_PWA } from "../pwa";
import type { SyncRecord } from "../listening/syncData";
import { t } from "../i18n";
import { keepStoredProfile } from "../player/profileStore";
import { encodePassphrase } from "../deviceBackup/serverBackupCrypto";

// PWA の通信の時間切れ。アプリ版（Rust）の一覧・確認の時間切れと同じ 30 秒。
// 時間切れが無いと、通信が途中で止まったときに、成功も失敗もせずに待ち続け、「読み込み中」や「同期中」の印が戻らなくなる
export const WEB_TIMEOUT_MS = 30_000;
// ファイルを読み直す・探す操作は、サーバーでの処理に時間がかかるので、アプリ版と同じ 300 秒まで待つ
const SLOW_TIMEOUT_MS = 300_000;

async function webRequest<T>(path: string, method = "GET", body?: object, timeoutMs = WEB_TIMEOUT_MS): Promise<T> {
  const abort = new AbortController();
  const timer = window.setTimeout(() => abort.abort(), timeoutMs);
  try {
    const response = await fetch(`/api/v1${path}`, {
      method,
      mode: "same-origin",
      cache: "no-store",
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: abort.signal,
    }).catch(() => { throw new Error(t("err.noServer")); });
    if (response.status === 204) return undefined as T;
    // 本文の読み込みも、同じ時間切れの中で行う（途中で止まったら、つながらないものとして失敗にする）
    const data: unknown = await response.json().catch(() => null);
    return checked<T>(response, data);
  } finally {
    window.clearTimeout(timer);
  }
}

function checked<T>(response: Response, data: unknown): T {
  if (!response.ok || data === null) {
    const message = data && typeof data === "object" && "message" in data ? data.message : undefined;
    throw new Error(typeof message === "string" ? message : t("err.noServer"));
  }
  return data as T;
}

const trackPath = (id: string) => `/library/tracks/${encodeURIComponent(id)}`;
const playlistPath = (id: string) => `/playlists/${encodeURIComponent(id)}`;

// 音楽フォルダの中の1項目。
export type Entry = {
  name: string;
  kind: "file" | "folder";
  size: number | null;
  modified: number | null;
};

// フォルダの中身。
export type FolderListing = {
  path: string;
  entries: Entry[];
};

// 登録された曲の情報（必要な項目だけ）。タグがない項目は null。
export type RegisteredTrack = {
  id: string;
  source_path: string;
  title: string | null;
  artist: string | null;
};

// Mujica API の曲（Track の応答の形。タグがない項目は null）。
export type ApiTrack = {
  id: string;
  source_path: string;
  title: string | null;
  artist: string | null;
  album: string | null;
  album_artist?: string | null;
  genre: string | null;
  duration_ms: number;
  format: string;
  // 音楽フォルダのファイルが見つからないとき true（参照切れ）
  source_missing?: boolean;
  // ジャケット（カバー画像）が保存されているか
  has_cover?: boolean;
  content_hash?: string | null;
  // ジャケット画像の指紋（同じ絵なら同じ値）。古いサーバーは返さない
  cover_hash?: string | null;
  composer?: string | null; // 作曲者（タグの文字のまま。古いサーバーには無い）
  // ライブラリに登録された日時（サーバーの時計の UTC。「2026-11-26 15:52:13」の形）
  added_at?: string;
};

// 移動先の候補（同じファイル名の項目）。
export type RelinkCandidate = {
  path: string;
  size: number | null;
  size_matches: boolean;
  already_registered: boolean;
};

export type RelinkCandidates = {
  items: RelinkCandidate[];
  truncated: boolean;
};

// 曲一覧の応答（ページング情報つき）。
export type TrackList = {
  items: ApiTrack[];
  total: number;
  limit: number;
  offset: number;
};

// ライブラリの曲一覧を取る。q は検索語（空なら全部）。
export function listTracks(baseUrl: string, q: string, limit: number, offset: number): Promise<TrackList> {
  if (IS_PWA) {
    const query = new URLSearchParams({ limit: String(limit), offset: String(offset) });
    if (q.trim()) query.set("q", q.trim());
    return webRequest(`/library/tracks?${query}`);
  }
  return invoke<TrackList>("mujica_list_tracks", { baseUrl, q, limit, offset });
}

// プレイリスト（Mujica API の応答の形。track_ids は並び順どおりの曲 ID）。
export type Playlist = {
  id: string;
  name: string;
  created_at: string;
  updated_at: string;
  track_ids: string[];
};

// プレイリストの一覧を取る。
export function listPlaylists(baseUrl: string): Promise<Playlist[]> {
  if (IS_PWA) return webRequest("/playlists");
  return invoke<Playlist[]>("mujica_list_playlists", { baseUrl });
}

// プレイリストを作る（名前は前後の空白を除いて 1〜200 文字）。
export function createPlaylist(baseUrl: string, name: string): Promise<Playlist> {
  if (IS_PWA) return webRequest("/playlists", "POST", { name });
  return invoke<Playlist>("mujica_create_playlist", { baseUrl, name });
}

// プレイリストの名前を変える。
export function renamePlaylist(baseUrl: string, id: string, name: string): Promise<Playlist> {
  if (IS_PWA) return webRequest(playlistPath(id), "PATCH", { name });
  return invoke<Playlist>("mujica_rename_playlist", { baseUrl, id, name });
}

// プレイリストの並び順を変える（ids は上から順に並べた ID）。
export function reorderPlaylists(baseUrl: string, ids: string[]): Promise<unknown> {
  if (IS_PWA) return webRequest("/playlists/order", "PUT", { ids });
  return invoke<unknown>("mujica_reorder_playlists", { baseUrl, ids });
}

// 曲のタグと音声特性を、音楽フォルダのファイルから読み直す。
export function rescanTrack(baseUrl: string, id: string): Promise<ApiTrack> {
  if (IS_PWA) return webRequest(`${trackPath(id)}/rescan`, "POST", undefined, SLOW_TIMEOUT_MS);
  return invoke<ApiTrack>("mujica_rescan_track", { baseUrl, id });
}

// 参照切れの曲について、同じ名前の移動先の候補を探す。
export function relinkCandidates(baseUrl: string, id: string): Promise<RelinkCandidates> {
  if (IS_PWA) return webRequest(`${trackPath(id)}/relink-candidates`, "GET", undefined, SLOW_TIMEOUT_MS);
  return invoke<RelinkCandidates>("mujica_relink_candidates", { baseUrl, id });
}

// 曲の参照先を、選んだ移動先のパスに直す（曲 ID は変わらない）。
export function relinkTrack(baseUrl: string, id: string, path: string): Promise<ApiTrack> {
  if (IS_PWA) return webRequest(`${trackPath(id)}/relink`, "POST", { path }, SLOW_TIMEOUT_MS);
  return invoke<ApiTrack>("mujica_relink_track", { baseUrl, id, path });
}

// 曲をライブラリから外す。音楽フォルダのファイルは消えない（カタログの行だけが消える）。
export function removeTrack(baseUrl: string, id: string): Promise<unknown> {
  if (IS_PWA) return webRequest(trackPath(id), "DELETE");
  return invoke("mujica_remove_track", { baseUrl, id });
}

// プレイリストを削除する（曲そのものは消えない。プレイリストとの対応だけが消える）。
export function deletePlaylist(baseUrl: string, id: string): Promise<unknown> {
  if (IS_PWA) return webRequest(playlistPath(id), "DELETE");
  return invoke("mujica_delete_playlist", { baseUrl, id });
}

// プレイリストの曲を、指定の並びに置き換える。
export function setPlaylistTracks(baseUrl: string, id: string, trackIds: string[]): Promise<Playlist> {
  if (IS_PWA) return webRequest(`${playlistPath(id)}/tracks`, "PUT", { track_ids: trackIds });
  return invoke<Playlist>("mujica_set_playlist_tracks", { baseUrl, id, trackIds });
}

// 疎通確認。Mujica API の応答（サービス名とバージョン）を返す。
export function checkHealth(baseUrl: string): Promise<unknown> {
  if (IS_PWA) return webRequest("/health");
  return invoke("mujica_health", { baseUrl });
}

// 音楽フォルダの中のフォルダ一覧を取る。path は音楽フォルダからの相対パス（直下は空文字）。
export function listFolder(baseUrl: string, path: string): Promise<FolderListing> {
  if (IS_PWA) return webRequest(`/source/files?${new URLSearchParams({ path })}`);
  return invoke<FolderListing>("mujica_list_folder", { baseUrl, path });
}

// 曲をライブラリに登録する。Mujica API が音楽フォルダのファイルからタグを読む。
export function registerTrack(baseUrl: string, path: string): Promise<RegisteredTrack> {
  if (IS_PWA) return webRequest("/library/tracks", "POST", { path }, SLOW_TIMEOUT_MS);
  return invoke<RegisteredTrack>("mujica_register_track", { baseUrl, path });
}

// 取り込みジョブ（Mujica API の応答の形）。
export type ImportJob = {
  rescan?: boolean;
  id: string;
  source_path: string;
  status: "queued" | "running" | "cancelling" | "cancelled" | "completed" | "failed" | "interrupted";
  total: number;
  processed: number;
  imported: number;
  failed: number;
  skipped_links: number;
  error: string | null;
  created_at: string;
  updated_at: string;
  failures: { path: string; code: string; message: string }[];
  failures_truncated: boolean;
};

// フォルダの取り込み、または登録曲のタグの読み直しを始める。
export function startImportJob(baseUrl: string, path: string, rescan = false): Promise<ImportJob> {
  if (IS_PWA) return webRequest(rescan ? "/rescan-jobs" : "/import-jobs", "POST", { path });
  return invoke<ImportJob>("mujica_start_import_job", { baseUrl, path, rescan });
}

// 取り込みジョブの一覧。
export function listImportJobs(baseUrl: string): Promise<ImportJob[]> {
  if (IS_PWA) return webRequest("/import-jobs");
  return invoke<ImportJob[]>("mujica_list_import_jobs", { baseUrl });
}

// ジョブの停止（cancel）・再開（resume）・失敗分の再試行（retry-failures）。
export function importJobAction(
  baseUrl: string,
  id: string,
  action: "cancel" | "resume" | "retry-failures",
): Promise<ImportJob> {
  if (IS_PWA) return webRequest(`/import-jobs/${encodeURIComponent(id)}/${action}`, "POST");
  return invoke<ImportJob>("mujica_import_job_action", { baseUrl, id, action });
}

// 曲を端末に保存する（オフラインで聴くため）。保存したファイルのパスを返す。
//   quality：保存する品質（F25。サーバーで AAC に変換する。無ければ元の音質）
//   origin：manual（自分で保存）・smart（スマートダウンロードが保存。一括ダウンロードの「中止」では止まらない）
export function downloadTrack(
  baseUrl: string,
  id: string,
  options: { quality?: "original" | "standard" | "saver"; origin?: "manual" | "smart" } = {},
): Promise<string> {
  return invoke<string>("mujica_download_track", { baseUrl, id, quality: options.quality ?? "original", origin: options.origin ?? "manual" }).then(
    async (path) => {
      // 解析結果も一緒に端末に置く（電波が無くても光の演出とつなぎを動かすため）。置けなくても保存は成功のまま
      await keepStoredProfile(baseUrl, id).catch(() => {});
      return path;
    },
  );
}

// 保存した曲の一覧の 1 件（id はサーバーの曲 ID。saved_at は UNIX 秒）
export type OfflineEntry = {
  id: string;
  path: string;
  origin: "manual" | "smart";
  quality: "original" | "standard" | "saver"; // 実際に保存した品質
  requested: "original" | "standard" | "saver"; // 頼んだ品質（小さくならない曲は、頼んでも元の音質で保存される）
  saved_at: number;
  bytes: number;
};

// 保存した曲の一覧（品質・自分で保存したか自動か・保存した時刻・大きさ）
export function offlineEntries(): Promise<OfflineEntry[]> {
  return invoke<OfflineEntry[]>("mujica_offline_entries");
}

// 自動で保存した曲を、自分で保存した曲にする（自動では消されなくなる）
export function setOfflineOrigin(id: string, origin: "manual" | "smart"): Promise<void> {
  return invoke<void>("mujica_set_offline_origin", { id, origin });
}

// ダウンロードを中止したときのエラー文（Rust の DOWNLOAD_CANCELLED と同じ。失敗と中止を見分けるのに使う）
export const DOWNLOAD_CANCELLED = "ダウンロードを中止しました";

// 一括ダウンロードを中止する（今の曲は途中でやめ、書きかけは消える）
export function cancelDownloads(): Promise<void> {
  return invoke<void>("mujica_cancel_downloads");
}

// 中止の合図を下ろす（新しい一括ダウンロードを始める前に呼ぶ）
export function resetDownloadCancel(): Promise<void> {
  return invoke<void>("mujica_reset_download_cancel");
}

// ダウンロードの進み具合（id はサーバーの曲 ID。total は、サーバーが大きさを教えないときは null）
export type DownloadProgress = { id: string; received: number; total: number | null };

// 進み具合の知らせを受け取る。戻り値の関数を呼ぶと、受け取るのをやめる
export function onDownloadProgress(handler: (progress: DownloadProgress) => void): Promise<() => void> {
  return listen<DownloadProgress>("mujica-download-progress", (event) => handler(event.payload));
}

// 端末に保存済みの曲（曲 ID → ファイルのパス）。
export function offlineFiles(): Promise<Record<string, string>> {
  return invoke<Record<string, string>>("mujica_offline_files");
}

// 端末の保存を消す（ライブラリや音楽フォルダには影響しない）。
export function deleteOffline(id: string): Promise<void> {
  return invoke<void>("mujica_delete_offline", { id });
}

// 端末の音声ファイルを、音楽フォルダの folder に保存して登録する（Mujica 経由）。
// localPath は端末のファイルの場所（ファイル選択で得たもの）。応答は登録された曲。
export function uploadFile(baseUrl: string, folder: string, localPath: string): Promise<ApiTrack> {
  return invoke<ApiTrack>("mujica_upload_file", { baseUrl, folder, localPath });
}

// ブラウザ版：選んだファイルを、そのままサーバーに送る。folder が空なら、サーバーがタグから置き場所を決める。
// 大きい曲は時間がかかるので、時間切れは設けない
export async function uploadWebFile(folder: string, file: File): Promise<ApiTrack> {
  const query = new URLSearchParams({ folder, name: file.name });
  const response = await fetch(`/api/v1/library/upload?${query}`, { method: "PUT", mode: "same-origin", body: file })
    .catch(() => { throw new Error(t("err.noServer")); });
  const data: unknown = await response.json().catch(() => null);
  return checked<ApiTrack>(response, data);
}

// 画面に落とした音声を、この端末のライブラリに追加する（アプリ専用のフォルダにコピーする）
export async function addLocalFile(file: File): Promise<LocalTrack> {
  const data = new Uint8Array(await file.arrayBuffer());
  return invoke<LocalTrack>("local_add_file", data, { headers: { "x-file-name": encodeURIComponent(file.name) } });
}

// 曲を、この端末のライブラリから削除する（元のファイルは消さない）
export function removeLocalTrack(id: string): Promise<void> {
  return invoke<void>("local_remove_track", { id });
}

// ゲームの記録（サーバーでの形）
export type ServerGameRecord = {
  board: string; at: number; correct: number; answered: number; planned: number;
  total_sec: number; cleared: boolean; speed?: number;
};

// ゲームの記録の同期。こちらの記録を足して、サーバーにある記録を全部受け取る
export function syncGameRecords(baseUrl: string, records: ServerGameRecord[]): Promise<{ records: ServerGameRecord[] }> {
  const body = { records };
  if (IS_PWA) return webRequest("/sync/game", "POST", body);
  return invoke("mujica_sync_game", { baseUrl, body });
}

// 端末のライブラリの曲（サーバーを使わない。id は内容のハッシュ、path は端末のファイルの場所）。
export type LocalTrack = {
  id: string;
  path: string;
  title: string | null;
  artist: string | null;
  album_artist: string | null;
  album: string | null;
  genre: string | null;
  duration_ms: number;
  format: string;
  file_size: number;
  content_hash: string;
};

// 端末のプレイリスト（並び順どおりの曲 ID）。
export type LocalPlaylist = {
  id: string;
  name: string;
  track_ids: string[];
  // サーバーの同じプレイリストの ID（一度つながったら変わらない）
  remote_id: string | null;
  // 最後に変わった日時（同期で新しいほうを採用する印）
  updated_at: string;
};

// 端末の音声ファイルを取り込む。取り込めた曲を返す。
export function importLocalFiles(paths: string[]): Promise<LocalTrack[]> {
  return invoke<LocalTrack[]>("local_import_files", { paths });
}

// 端末のライブラリの曲一覧（検索語つき）。
export function listLocalTracks(q: string): Promise<LocalTrack[]> {
  return invoke<LocalTrack[]>("local_list_tracks", { q });
}

export function listLocalPlaylists(): Promise<LocalPlaylist[]> {
  return invoke<LocalPlaylist[]>("local_list_playlists");
}

export function createLocalPlaylist(name: string, trackIds?: string[]): Promise<LocalPlaylist> {
  return invoke<LocalPlaylist>("local_create_playlist", { name, trackIds });
}

export function setLocalPlaylistTracks(id: string, trackIds: string[]): Promise<void> {
  return invoke<void>("local_set_playlist_tracks", { id, trackIds });
}

export function renameLocalPlaylist(id: string, name: string): Promise<void> {
  return invoke<void>("local_rename_playlist", { id, name });
}

export function deleteLocalPlaylist(id: string): Promise<void> {
  return invoke<void>("local_delete_playlist", { id });
}

// サーバーの同じプレイリストに合わせる（名前・曲・日時を書き換え、サーバーの ID とつなぐ）。
export function setLocalPlaylistSync(
  id: string,
  remoteId: string,
  name: string,
  trackIds: string[],
  updatedAt: string,
): Promise<void> {
  return invoke<void>("local_set_playlist_sync", { id, remoteId, name, trackIds, updatedAt });
}

// サーバーの同期の一覧（曲の内容のハッシュ、まだ無い曲は null）。
export type SyncManifest = {
  tracks: {
    id: string;
    source_path: string;
    content_hash: string | null;
    artist: string | null;
    album_artist: string | null;
    album: string | null;
  }[];
  // プレイリスト（track_ids はサーバーの曲 ID の並び）
  playlists: { id: string; name: string; updated_at: string; track_ids: string[] }[];
};

export function fetchSyncManifest(baseUrl: string): Promise<SyncManifest> {
  return invoke<SyncManifest>("mujica_sync_manifest", { baseUrl });
}

// サーバーの曲を端末に取り込む（音声を端末に保存し、内容のハッシュを確かめてから登録する）。
export function importFromServer(baseUrl: string, id: string, contentHash: string): Promise<LocalTrack> {
  return invoke<LocalTrack>("local_import_from_server", { baseUrl, id, contentHash });
}

// お気に入り・スター付き・再生の記録の同期。since より後の変更を受け取り、こちらの変更を送る
export function syncListening(
  baseUrl: string, since: number, changes: SyncRecord[],
): Promise<{ seq: number; more: boolean; changes: SyncRecord[] }> {
  const body = { since, changes };
  if (IS_PWA) return webRequest("/sync/listening", "POST", body);
  return invoke("mujica_sync_listening", { baseUrl, body });
}

// サーバーのバックアップ（プレイリスト・お気に入り・スター付き・再生の記録・再生履歴）の復元の結果。
// dry_run のときは、何も書き込まず、戻したらどうなるかだけを返す
export type ServerRestoreReport = {
  dry_run: boolean;
  playlists_created: number;
  playlists_skipped: number;
  playlists_renamed: number;
  playlists_completed: number;
  playlist_tracks_missing: number;
  history_added: number;
  history_skipped: number;
  history_unmatched: number;
  listening_records: number;
  matched_by_hash: number;
  matched_by_info: number;
  unmatched_total: number;
  unmatched: { title: string; artist: string; album: string; path: string }[];
  // 復元の前に、サーバー機へ残した、今の状態の控え（残すものが無ければ null）
  safety_copy: string | null;
};

// サーバーのエラーの本文（{ error: { message } }）から、画面に出す文を取る
async function serverMessage(response: Response): Promise<string> {
  const data: unknown = await response.json().catch(() => null);
  const message = data && typeof data === "object" && "error" in data && data.error && typeof data.error === "object" && "message" in data.error
    ? data.error.message : undefined;
  return typeof message === "string" ? message : t("err.noServer");
}

// パスフレーズを渡すヘッダー（サーバーと同じ名前）。URL に載せるとアクセスの記録に残るので、ヘッダーで渡す
const PASSPHRASE_HEADER = "x-mujica-passphrase";

// サーバーのバックアップを書き出す。本文を、そのまま文字列で返す（保存は呼び出し側が行う）。
// パスフレーズを渡すと、サーバーが暗号化して返す
export async function downloadServerBackup(baseUrl: string, passphrase?: string): Promise<string> {
  const encoded = passphrase ? encodePassphrase(passphrase) : null;
  if (!IS_PWA) return invoke<string>("mujica_backup_download", { baseUrl, passphrase: encoded });
  const response = await fetch("/api/v1/backup", { mode: "same-origin", cache: "no-store", headers: encoded ? { [PASSPHRASE_HEADER]: encoded } : {} })
    .catch(() => { throw new Error(t("err.noServer")); });
  if (!response.ok) throw new Error(await serverMessage(response));
  return response.text();
}

// サーバーのバックアップを戻す。dryRun なら、何も書き込まず、結果だけを返す
// 暗号化されたバックアップには、パスフレーズを渡す
export async function restoreServerBackup(baseUrl: string, json: string, dryRun: boolean, passphrase?: string): Promise<ServerRestoreReport> {
  const encoded = passphrase ? encodePassphrase(passphrase) : null;
  if (!IS_PWA) return invoke<ServerRestoreReport>("mujica_backup_restore", { baseUrl, json, dryRun, passphrase: encoded });
  const response = await fetch(`/api/v1/backup/restore?dry_run=${dryRun}`, {
    method: "POST",
    mode: "same-origin",
    cache: "no-store",
    headers: { "Content-Type": "application/json", ...(encoded ? { [PASSPHRASE_HEADER]: encoded } : {}) },
    body: json,
  }).catch(() => { throw new Error(t("err.noServer")); });
  if (!response.ok) throw new Error(await serverMessage(response));
  return (await response.json()) as ServerRestoreReport;
}
