// サーバーを使っているとき、お気に入り・スター付き・再生の記録を端末の間で合わせる。
// 起動したとき、記録が変わったとき、アプリに戻ったとき、つながり直したとき、開いている間は 1 分ごとに行う。
import { useEffect } from "react";
import { syncListening } from "../qiDrive/client";
import { finishSync, prepareSync, watchListening } from "./listeningStore";
import type { SyncRecord } from "./syncData";

const DELAY = 2000; // 続けて操作したときは、まとめて送る
const INTERVAL = 60_000;
const BATCH = 500; // 一度に送る数

async function syncOnce(baseUrl: string, scope: string): Promise<void> {
  const { state, changes } = await prepareSync(scope);
  const remote: SyncRecord[] = [];
  let since = state.seq;
  let sent = 0;
  let more = false;
  do {
    const response = await syncListening(baseUrl, since, changes.slice(sent, sent + BATCH));
    sent += BATCH;
    since = response.seq;
    more = response.more;
    remote.push(...response.changes);
  } while (more || sent < changes.length);
  await finishSync(scope, state, changes, since, remote);
}

export function useListeningSync(baseUrl: string, scope: string): void {
  useEffect(() => {
    if (!baseUrl) return;
    let active = true;
    let running = false;
    let again = false;
    let timer: number | undefined;
    async function run() {
      if (running) { again = true; return; }
      running = true;
      // 届かないときは、次の機会にやり直す（変更は端末に残っている）
      await syncOnce(baseUrl, scope).catch(() => {});
      running = false;
      if (again && active) { again = false; later(); }
    }
    function later() {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void run(), DELAY);
    }
    const wake = () => { if (document.visibilityState === "visible") void run(); };
    const stop = watchListening((change) => {
      // 取り込みやバックアップの復元の知らせでも動かす（差が無ければ何も送らない）
      if ("historyReset" in change || (change.scope === scope && !("writeFailed" in change))) later();
    });
    const interval = window.setInterval(wake, INTERVAL);
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    window.addEventListener("focus", wake);
    void run();
    return () => {
      active = false;
      stop();
      window.clearTimeout(timer);
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
      window.removeEventListener("focus", wake);
    };
  }, [baseUrl, scope]);
}
