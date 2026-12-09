// サーバーのバックアップを、パソコンの決めたフォルダへ、自動で保存する（デスクトップ版）。
// 保存先のフォルダは、OS のダイアログで選んだものを Rust 側が覚えている。ここからは、中身と、決まった形のファイル名だけを渡す。
import { invoke, isTauri } from "@tauri-apps/api/core";
import { downloadServerBackup } from "../qiDrive/client";

/** 前回の保存から、この時間（1 日）がたったら、次を保存する */
export const AUTO_INTERVAL_MS = 24 * 60 * 60 * 1000;
/** 失敗したときに、やり直すまで待つ時間 */
export const RETRY_AFTER_FAILURE_MS = 30 * 60 * 1000;
/** 確かめる間隔 */
const CHECK_MS = 30 * 60 * 1000;

const EXPORTED_KEY = "mujica.serverBackupExportedAt";
const AUTO_KEY = "mujica.serverBackupAuto";

// ---- このパソコンへ最後に書き出した日時（手動の書き出しも、自動保存も）。接続先ごと ----

export function readExportedAt(baseUrl: string): number | null {
  try {
    const value = Number(JSON.parse(localStorage.getItem(EXPORTED_KEY) ?? "{}")[baseUrl]);
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

export function rememberExportedAt(baseUrl: string, at: number) {
  try {
    const all = JSON.parse(localStorage.getItem(EXPORTED_KEY) ?? "{}");
    localStorage.setItem(EXPORTED_KEY, JSON.stringify({ ...all, [baseUrl]: at }));
  } catch {
    // 覚えられなくても、書き出し自体は成功している
  }
}

// ---- 自動保存の状態（最後に成功した日時と、最後の失敗） ----

export type AutoState = { savedAt?: number; failedAt?: number; error?: string };

export function readAutoState(baseUrl: string): AutoState {
  try {
    const value = JSON.parse(localStorage.getItem(AUTO_KEY) ?? "{}")[baseUrl];
    return value && typeof value === "object" ? (value as AutoState) : {};
  } catch {
    return {};
  }
}

function writeAutoState(baseUrl: string, state: AutoState) {
  try {
    const all = JSON.parse(localStorage.getItem(AUTO_KEY) ?? "{}");
    localStorage.setItem(AUTO_KEY, JSON.stringify({ ...all, [baseUrl]: state }));
  } catch {
    // 覚えられなければ、次の確認のときに、もう一度保存を試すだけ
  }
}

/** 今、自動保存を行うべきか。前回の成功から 1 日たっているか、前回の失敗から少し待ったときだけ */
export function isDue(state: AutoState, now: number): boolean {
  if (state.savedAt !== undefined && now - state.savedAt < AUTO_INTERVAL_MS) return false;
  if (state.failedAt !== undefined && now - state.failedAt < RETRY_AFTER_FAILURE_MS) return false;
  return true;
}

/** 保存するファイル名（`mujica-backup-server-2026-12-09.json`）。同じ日の保存は、置き換える */
export function serverBackupName(at: number): string {
  return `mujica-backup-server-${new Date(at).toISOString().slice(0, 10)}.json`;
}

export type AutoResult = "saved" | "skipped" | "no-folder" | "failed";

/** 保存先が決まっていて、時期が来ていれば（force なら、すぐ）、サーバーのバックアップを保存先へ保存する */
export async function runAutoServerBackup(baseUrl: string, options: { force?: boolean; now?: number } = {}): Promise<AutoResult> {
  if (!isTauri() || !baseUrl) return "skipped";
  const now = options.now ?? Date.now();
  const state = readAutoState(baseUrl);
  if (!options.force && !isDue(state, now)) return "skipped";
  try {
    const folder = await invoke<string | null>("server_backup_folder");
    if (!folder) return "no-folder";
    const json = await downloadServerBackup(baseUrl);
    if (!(await invoke<boolean>("save_server_backup_auto", { json, name: serverBackupName(now) }))) return "no-folder";
    writeAutoState(baseUrl, { savedAt: now });
    rememberExportedAt(baseUrl, now);
    return "saved";
  } catch (error) {
    writeAutoState(baseUrl, { savedAt: state.savedAt, failedAt: now, error: error instanceof Error ? error.message : String(error) });
    return "failed";
  }
}

/** アプリを開いている間、30 分おきに確かめて、時期が来ていれば自動で保存する。開いてすぐは、起動の負荷を避けて少し待つ */
export function startAutoServerBackup(baseUrl: string): () => void {
  if (!isTauri() || !baseUrl) return () => {};
  const tick = () => void runAutoServerBackup(baseUrl);
  const first = window.setTimeout(tick, 20_000);
  const timer = window.setInterval(tick, CHECK_MS);
  return () => {
    window.clearTimeout(first);
    window.clearInterval(timer);
  };
}
