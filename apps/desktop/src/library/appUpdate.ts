// Desktop アプリの更新。GitHub に公開したリリースを見に行き、新しい版があれば、アプリの中から入れ替える。
// 受け取ったものが本物かは、tauri.conf.json の公開鍵で確かめてから入れる（確かめるのは更新の部品）。
import { useSyncExternalStore } from "react";

const KEY = "mujica.updateCheck"; // "off" なら、自動では見に行かない
export const CHECK_EVERY_MS = 24 * 60 * 60 * 1000;

// 更新の部品（@tauri-apps/plugin-updater）が返すもののうち、使う分だけ
export type FoundUpdate = {
  version: string;
  downloadAndInstall: (onEvent: (event: DownloadEvent) => void) => Promise<void>;
};
export type DownloadEvent =
  | { event: "Started"; data: { contentLength?: number } }
  | { event: "Progress"; data: { chunkLength: number } }
  | { event: "Finished" };

export type UpdateState =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "latest" }
  | { kind: "available"; version: string }
  | { kind: "installing"; version: string; percent: number | null }
  | { kind: "error"; message: string };

// 更新の確認とダウンロードの時間切れ（ミリ秒）。無いと、通信が止まったときに「確認中」「インストール中」のまま戻らない。
// ダウンロードは全体の時間なので、細い回線でも届くように長めにする
const CHECK_TIMEOUT_MS = 30_000;
const DOWNLOAD_TIMEOUT_MS = 15 * 60_000;

export function createUpdater(check: () => Promise<FoundUpdate | null>, relaunch: () => Promise<void>) {
  let state: UpdateState = { kind: "idle" };
  let found: FoundUpdate | null = null;
  let running: Promise<UpdateState> | null = null;
  const listeners = new Set<() => void>();
  const set = (next: UpdateState) => {
    state = next;
    listeners.forEach((listener) => listener());
    return next;
  };

  // quiet：自動の確認。つながらないなどの失敗は、知らせずに前の表示のままにする
  function lookFor(quiet = false): Promise<UpdateState> {
    if (state.kind === "installing") return Promise.resolve(state);
    if (running) return running;
    const before = state;
    set({ kind: "checking" });
    running = check()
      .then((update) => {
        found = update;
        return set(update ? { kind: "available", version: update.version } : { kind: "latest" });
      })
      .catch((error) => set(quiet ? before : { kind: "error", message: String(error) }))
      .finally(() => {
        running = null;
      });
    return running;
  }

  async function install(): Promise<void> {
    if (!found || state.kind === "installing") return;
    const { version } = found;
    let total = 0;
    let received = 0;
    set({ kind: "installing", version, percent: null });
    try {
      await found.downloadAndInstall((event) => {
        if (event.event === "Started") total = event.data.contentLength ?? 0;
        if (event.event !== "Progress" || !total) return;
        received += event.data.chunkLength;
        set({ kind: "installing", version, percent: Math.min(100, Math.floor((received / total) * 100)) });
      });
      await relaunch();
    } catch (error) {
      set({ kind: "error", message: String(error) });
    }
  }

  return {
    check: lookFor,
    install,
    get: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export const updater = createUpdater(
  async () => {
    const update = await (await import("@tauri-apps/plugin-updater")).check({ timeout: CHECK_TIMEOUT_MS });
    if (!update) return null;
    return {
      version: update.version,
      downloadAndInstall: (onEvent) => update.downloadAndInstall(onEvent, { timeout: DOWNLOAD_TIMEOUT_MS }),
    };
  },
  async () => (await import("@tauri-apps/plugin-process")).relaunch(),
);

export function useUpdateState(): UpdateState {
  return useSyncExternalStore(updater.subscribe, updater.get);
}

export function loadAutoCheck(): boolean {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
}

export function saveAutoCheck(on: boolean) {
  try {
    localStorage.setItem(KEY, on ? "on" : "off");
  } catch {
    // 保存できない環境でも、開いている間は使える
  }
}
