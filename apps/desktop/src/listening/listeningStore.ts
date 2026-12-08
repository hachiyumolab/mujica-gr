import { emptyProfile, type Listen, type ListeningProfile } from "./listeningData";
import { acknowledge, applyRemote, detectChanges, emptySyncState, pendingChanges, type SyncRecord, type SyncState } from "./syncData";
import { mergeBackupProfile } from "../deviceBackup/merge";
import type { BackupListen, DesktopBackup } from "../deviceBackup/format";
import { t } from "../i18n";

const DATABASE = "mujica-listening";
let database: Promise<IDBDatabase> | undefined;

function openDatabase(): Promise<IDBDatabase> {
  if (!database) {
    database = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DATABASE, 2);
      request.onupgradeneeded = (event) => {
        if (event.oldVersion < 1) {
          request.result.createObjectStore("profiles");
          request.result.createObjectStore("listens", { keyPath: ["scope", "id"] }).createIndex("scope", "scope");
        }
        // 同期の続きの位置。記録と同じデータベースに置く（片方だけ消えて「全部外した」と伝わらないように）
        request.result.createObjectStore("sync");
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          database = undefined;
        };
        resolve(db);
      };
    }).catch((error: unknown) => {
      database = undefined;
      throw error;
    });
  }
  return database;
}

type Change = { scope: string; profile: ListeningProfile } | { scope: string; listen: Listen } |
  { scope: string; writeFailed: true } | { scope: string; restored: true } | { historyReset: true };
const listeners = new Set<(change: Change) => void>();
let channel: BroadcastChannel | undefined;

export function watchListening(listener: (change: Change) => void): () => void {
  if (!channel && typeof BroadcastChannel === "function") {
    channel = new BroadcastChannel(DATABASE);
    channel.onmessage = (event: MessageEvent<Change>) => notify(event.data, false);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      channel?.close();
      channel = undefined;
    }
  };
}

function notify(change: Change, broadcast = true) {
  for (const listener of listeners) listener(change);
  if (broadcast && !("writeFailed" in change)) channel?.postMessage(change);
}

function read<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function committed(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error(t("err.deviceSaveIncomplete")));
  });
}

export async function loadProfile(scope: string): Promise<ListeningProfile> {
  const db = await openDatabase();
  return (await read(db.transaction("profiles").objectStore("profiles").get(scope))) ?? emptyProfile();
}

export async function loadListens(scope: string): Promise<Listen[]> {
  const db = await openDatabase();
  return read(db.transaction("listens").objectStore("listens").index("scope").getAll(scope));
}

export async function resetListeningHistory(): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction("listens", "readwrite");
  tx.objectStore("listens").clear();
  await committed(tx);
  // ホーム用の最近の曲は旧版の保存先も消しておく。
  for (const mode of ["unified", "server", "device"]) {
    try { localStorage.removeItem(`mujica.recent.${mode}`); } catch { /* 保存領域が使えない場合も表示は更新する。 */ }
  }
  notify({ historyReset: true });
}

export async function readListeningBackup(scope: string): Promise<{ profile: ListeningProfile; listens: Listen[] }> {
  const db = await openDatabase();
  const tx = db.transaction(["profiles", "listens"]);
  const [profile, listens] = await Promise.all([
    read<ListeningProfile | undefined>(tx.objectStore("profiles").get(scope)),
    read<Listen[]>(tx.objectStore("listens").index("scope").getAll(scope)),
  ]);
  return { profile: profile ?? emptyProfile(), listens };
}

// 履歴と個人リストは一度に書く。中断した場合はどちらも元の状態に戻る。
export async function restoreListeningBackup(
  scope: string, profile: DesktopBackup["profile"], listens: readonly BackupListen[],
): Promise<{ added: number; updated: number }> {
  const db = await openDatabase();
  const tx = db.transaction(["profiles", "listens"], "readwrite");
  const done = committed(tx);
  const profiles = tx.objectStore("profiles");
  const events = tx.objectStore("listens");
  const currentProfile = profiles.get(scope);
  const currentEvents = events.index("scope").getAll(scope);
  let added = 0;
  let updated = 0;
  let applied = false;
  let failure: unknown;
  function restore() {
    if (applied || currentProfile.readyState !== "done" || currentEvents.readyState !== "done") return;
    applied = true;
    try {
      const current: ListeningProfile = currentProfile.result ?? emptyProfile();
      const next = mergeBackupProfile(current, profile);
      if (next !== current) profiles.put(next, scope);
      const previous = new Map<string, Listen>((currentEvents.result as Listen[]).map((row) => [row.id, row]));
      for (const row of listens) {
        const saved = previous.get(row.id);
        if (saved && (saved.counted || !row.counted)) continue;
        // ID が同じ履歴は元の曲と時刻を保ち、集計済みの印だけを足す。
        const next: Listen = saved ? { ...saved, counted: true } : { ...row, scope };
        events.put(next);
        previous.set(next.id, next);
        if (saved) updated += 1;
        else added += 1;
      }
    } catch (error) {
      failure = error;
      tx.abort();
    }
  }
  currentProfile.onsuccess = restore;
  currentEvents.onsuccess = restore;
  try {
    await done;
  } catch (error) {
    throw failure ?? error;
  }
  notify({ scope, restored: true });
  return { added, updated };
}

// 同じトランザクションで現在のリストを読み、更新する。アプリを閉じても切り替えの途中は残らない。
export async function updateProfile(scope: string, change: (profile: ListeningProfile) => ListeningProfile): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction("profiles", "readwrite");
  const done = committed(tx);
  const store = tx.objectStore("profiles");
  const request = store.get(scope);
  let saved: ListeningProfile | undefined;
  let failure: unknown;
  request.onsuccess = () => {
    try {
      const current: ListeningProfile = request.result ?? emptyProfile();
      const next = change(current);
      if (next === current) return;
      saved = { ...next, revision: current.revision + 1 };
      store.put(saved, scope);
    } catch (error) {
      failure = error;
      tx.abort();
    }
  };
  try {
    await done;
  } catch (error) {
    throw failure ?? error;
  }
  if (saved) notify({ scope, profile: saved });
}

export async function saveListen(listen: Listen): Promise<void> {
  try {
    const db = await openDatabase();
    const tx = db.transaction("listens", "readwrite");
    const done = committed(tx);
    const store = tx.objectStore("listens");
    let saved = !listen.counted;
    if (listen.counted) {
      // リセットで消えた再生記録を、再生中の集計処理で作り直さない。
      const lookup = store.getKey([listen.scope, listen.id]);
      lookup.onsuccess = () => {
        if (lookup.result === undefined) return;
        saved = true;
        store.put(listen);
      };
    } else {
      store.put(listen);
    }
    await done;
    if (saved) notify({ scope: listen.scope, listen });
  } catch {
    // 記録の失敗を表示し、音声再生は続ける。
    notify({ scope: listen.scope, writeFailed: true });
  }
}

// 記録・再生の記録・同期の位置を、1 つのトランザクションで読み書きする
async function syncTransaction<T>(scope: string, run: (
  state: SyncState, profile: ListeningProfile, listens: Listen[], tx: IDBTransaction,
) => T): Promise<T> {
  const db = await openDatabase();
  const tx = db.transaction(["profiles", "listens", "sync"], "readwrite");
  const done = committed(tx);
  const [state, profile, listens] = await Promise.all([
    read<SyncState | undefined>(tx.objectStore("sync").get(scope)),
    read<ListeningProfile | undefined>(tx.objectStore("profiles").get(scope)),
    read<Listen[]>(tx.objectStore("listens").index("scope").getAll(scope)),
  ]);
  const result = run(state ?? emptySyncState(), profile ?? emptyProfile(), listens, tx);
  await done;
  return result;
}

// 前回からの変更を見つけて、送るものを返す（圏外でも呼び、操作した時刻を残す）
export function prepareSync(scope: string): Promise<{ state: SyncState; changes: SyncRecord[] }> {
  return syncTransaction(scope, (previous, profile, listens, tx) => {
    const state = detectChanges(previous, profile, listens, Date.now());
    tx.objectStore("sync").put(state, scope);
    return { state, changes: pendingChanges(state, profile, listens) };
  });
}

// サーバーの返事を取り込む。画面の読み直しが要るときは、知らせる
export async function finishSync(
  scope: string, sent: SyncState, sentChanges: SyncRecord[], seq: number, remote: SyncRecord[],
): Promise<void> {
  const changed = await syncTransaction(scope, (previous, profile, listens, tx) => {
    // 送っている間の操作も拾ってから、取り込む
    const state = acknowledge(detectChanges(previous, profile, listens, Date.now()), sent, sentChanges);
    const result = applyRemote(state, profile, listens, remote, scope);
    tx.objectStore("sync").put({ ...result.state, seq }, scope);
    if (result.profile !== profile) tx.objectStore("profiles").put(result.profile, scope);
    const events = tx.objectStore("listens");
    for (const id of result.remove) events.delete([scope, id]);
    for (const listen of result.put) events.put(listen);
    return result.profile !== profile || result.put.length > 0 || result.remove.length > 0;
  });
  if (changed) notify({ scope, restored: true });
}

export function listeningId(): string {
  return Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => n.toString(16).padStart(8, "0")).join("");
}
