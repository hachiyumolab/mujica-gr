import { invoke, isTauri } from "@tauri-apps/api/core";
import { t } from "../i18n";
import { readListeningBackup, restoreListeningBackup } from "../listening/listeningStore";
import { createLocalPlaylist, listLocalPlaylists, listLocalTracks } from "../qiDrive/client";
import { BACKUP_FORMAT, BACKUP_LIMIT_BYTES, BACKUP_PREFERENCE_KEYS, backupLibrary, parseBackup, type BackupPreferences, type DesktopBackup } from "./format";
import { planPlaylistRestore } from "./merge";

async function playlistPlan(backup: DesktopBackup) {
  const deferred = () => ({ ready: [], skipped: 0, pending: backup.playlists.map(({ name, trackIds }) => ({ name, count: trackIds.length })) });
  if (!isTauri()) return { ...deferred(), unavailable: false };
  if (backup.playlists.length === 0) return { ...deferred(), unavailable: false };
  try {
    const [tracks, playlists] = await Promise.all([listLocalTracks(""), listLocalPlaylists()]);
    return { ...planPlaylistRestore(backup.playlists, playlists, new Set(tracks.map(({ id }) => id))), unavailable: false };
  } catch {
    return { ...deferred(), unavailable: true };
  }
}

export async function exportDesktopBackup(scope: string): Promise<boolean> {
  const preferences: BackupPreferences = {};
  for (const key of BACKUP_PREFERENCE_KEYS) {
    const value = localStorage.getItem(key);
    if (value !== null) preferences[key] = value;
  }
  const [{ profile, listens }, playlists] = await Promise.all([
    readListeningBackup(scope),
    isTauri() ? listLocalPlaylists() : Promise.resolve([]),
  ]);
  const backup: DesktopBackup = {
    format: BACKUP_FORMAT,
    version: 1,
    createdAt: Date.now(),
    library: backupLibrary(scope),
    preferences,
    profile: { currentSince: profile.currentSince, lists: profile.lists, past: profile.past },
    listens: listens.map(({ id, startedAt, track, counted }) => ({ id, startedAt, track, counted })),
    playlists: playlists.filter((row) => row.remote_id === null).map((row) => ({ name: row.name, trackIds: row.track_ids })),
  };
  // 実際に読み戻せる内容だけをファイルにする。
  const json = JSON.stringify(parseBackup(JSON.stringify(backup)));
  const file = new Blob([json], { type: "application/json" });
  if (file.size > BACKUP_LIMIT_BYTES) throw new Error(t("backup.tooBigSave"));
  const name = `mujica-backup-${new Date(backup.createdAt).toISOString().slice(0, 10)}.json`;
  if (isTauri()) return invoke<boolean>("save_desktop_backup", { json, name });
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  try {
    link.click();
    return true;
  } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export async function previewDesktopBackup(file: File, scope: string) {
  if (file.size > BACKUP_LIMIT_BYTES) throw new Error(t("backup.tooBigLoad"));
  const backup = parseBackup(await file.text());
  ensureLibrary(backup, scope);
  return { backup, playlists: await playlistPlan(backup), native: isTauri(), scope };
}

function ensureLibrary(backup: DesktopBackup, scope: string) {
  if (backup.library !== backupLibrary(scope)) {
    throw new Error(t("backup.mismatch"));
  }
}

function restorePreferences(preferences: BackupPreferences): number {
  const changed: { key: string; previous: string | null }[] = [];
  try {
    for (const key of BACKUP_PREFERENCE_KEYS) {
      const value = preferences[key];
      if (value === undefined) continue;
      const previous = localStorage.getItem(key);
      if (previous === value) continue;
      localStorage.setItem(key, value);
      changed.push({ key, previous });
    }
    return changed.length;
  } catch {
    for (const { key, previous } of changed.reverse()) {
      try {
        if (previous === null) localStorage.removeItem(key);
        else localStorage.setItem(key, previous);
      } catch {
        // 保存先にアクセスできなくなったときは、呼び出し側に失敗を伝える。
      }
    }
    throw new Error(t("backup.settingsFailed"));
  }
}

let restoring = false;

export async function restoreDesktopBackup(backup: DesktopBackup, scope: string) {
  if (restoring) throw new Error(t("backup.restoring"));
  restoring = true;
  try {
    return await applyDesktopBackup(backup, scope);
  } finally {
    restoring = false;
  }
}

async function applyDesktopBackup(backup: DesktopBackup, scope: string) {
  ensureLibrary(backup, scope);
  const plan = await playlistPlan(backup); // 確認画面の表示後に曲やリストが増えた可能性がある
  const errors: string[] = [];
  if (plan.unavailable) errors.push(t("backup.playlistsHeld"));
  let history: Awaited<ReturnType<typeof restoreListeningBackup>> | null = null;
  try {
    history = await restoreListeningBackup(scope, backup.profile, backup.listens);
  } catch {
    errors.push(t("backup.historyFailed"));
  }
  let created = 0;
  for (const playlist of plan.ready) {
    try {
      await createLocalPlaylist(playlist.name, playlist.trackIds);
      created += 1;
    } catch {
      errors.push(t("backup.playlistRestoreFailed", { name: playlist.name }));
    }
  }
  let preferences = 0;
  try {
    preferences = restorePreferences(backup.preferences);
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error));
  }
  return { history, created, preferences, pending: plan.pending.length, skipped: plan.skipped, errors };
}
