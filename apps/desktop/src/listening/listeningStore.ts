import { emptyProfile, type Listen, type ListeningProfile } from "./listeningData";

const DATABASE = "mujica-listening";
let database: Promise<IDBDatabase> | undefined;

function openDatabase(): Promise<IDBDatabase> {
  if (!database) {
    database = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DATABASE, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore("profiles");
        request.result.createObjectStore("listens", { keyPath: ["scope", "id"] }).createIndex("scope", "scope");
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

type Change = { scope: string; profile: ListeningProfile } | { scope: string; listen: Listen } | { scope: string; writeFailed: true };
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
    tx.onabort = () => reject(tx.error ?? new Error("端末への保存を完了できませんでした"));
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
    tx.objectStore("listens").put(listen);
    await committed(tx);
    notify({ scope: listen.scope, listen });
  } catch {
    // 記録の失敗を表示し、音声再生は続ける。
    notify({ scope: listen.scope, writeFailed: true });
  }
}

export function listeningId(): string {
  return Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => n.toString(16).padStart(8, "0")).join("");
}
