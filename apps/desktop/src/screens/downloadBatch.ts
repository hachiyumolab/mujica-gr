import { t } from "../i18n";
// 一括ダウンロード（端末に保存）の状態。画面右下のパネルに出す内容を、ここで計算する（画面から切り離して、テストできるように）。
// 曲は 1 曲ずつ順に保存する。保存中の曲は、届いたバイト数で進み具合を出す。

export type DownloadItemState = "waiting" | "active" | "done" | "failed" | "cancelled";

export type DownloadItem = {
  id: string; // 画面の曲 ID
  remoteId: string; // サーバーの曲 ID（進み具合の知らせは、この ID で届く）
  title: string;
  artist: string;
  state: DownloadItemState;
  received: number; // 届いたバイト数
  total: number | null; // 全体のバイト数（サーバーが教えないときは null）
  error?: string; // 失敗の理由
};

export type DownloadBatch = {
  items: DownloadItem[];
  cancelling: boolean; // 「中止」を押して、止まるのを待っているところ
  finished: boolean; // 全部終わった（中止で終わった場合も含む）
};

export function newBatch(items: Pick<DownloadItem, "id" | "remoteId" | "title" | "artist">[]): DownloadBatch {
  return { items: items.map((item) => ({ ...item, state: "waiting", received: 0, total: null })), cancelling: false, finished: false };
}

function update(batch: DownloadBatch, pick: (item: DownloadItem) => boolean, change: Partial<DownloadItem>): DownloadBatch {
  return { ...batch, items: batch.items.map((item) => (pick(item) ? { ...item, ...change } : item)) };
}

// その曲の保存を始めた
export function startItem(batch: DownloadBatch, id: string): DownloadBatch {
  return update(batch, (item) => item.id === id, { state: "active", received: 0, total: null });
}

// 進み具合の知らせ（保存中の曲にだけ当てる。遅れて届いた、終わった曲の知らせは無視する）
export function progressItem(batch: DownloadBatch, remoteId: string, received: number, total: number | null): DownloadBatch {
  return update(batch, (item) => item.remoteId === remoteId && item.state === "active", { received, total });
}

// その曲が終わった（済・失敗・中止）
export function finishItem(batch: DownloadBatch, id: string, state: "done" | "failed" | "cancelled", error?: string): DownloadBatch {
  return update(batch, (item) => item.id === id, { state, error });
}

// 中止したので、まだ始めていない曲を「中止」にする
export function cancelRest(batch: DownloadBatch): DownloadBatch {
  return update(batch, (item) => item.state === "waiting", { state: "cancelled" });
}

// 全体の進み具合（0〜1）。終わった曲は 1 曲ぶん、保存中の曲は届いた割合ぶんを足す
export function overallRatio(batch: DownloadBatch): number {
  if (batch.items.length === 0) return 0;
  const sum = batch.items.reduce((n, item) => {
    if (item.state === "done" || item.state === "failed" || item.state === "cancelled") return n + 1;
    if (item.state === "active" && item.total) return n + Math.min(1, item.received / item.total);
    return n;
  }, 0);
  return sum / batch.items.length;
}

// 曲の進み具合（0〜1）。大きさが分からないときは null（バーを「動いている」表示にする）
export function itemRatio(item: DownloadItem): number | null {
  if (item.state === "done") return 1;
  if (item.state !== "active" || !item.total) return null;
  return Math.min(1, item.received / item.total);
}

export function counts(batch: DownloadBatch) {
  const count = (state: DownloadItemState) => batch.items.filter((item) => item.state === state).length;
  return { total: batch.items.length, done: count("done"), failed: count("failed"), cancelled: count("cancelled"), active: count("active") };
}

// パネルの見出しの文
export function headline(batch: DownloadBatch): string {
  const c = counts(batch);
  if (!batch.finished) {
    if (batch.cancelling) return t("dl.cancelling");
    return t("dl.progress", { done: c.done + c.failed + c.active, total: c.total });
  }
  if (c.cancelled > 0) return t("dl.cancelled", { done: c.done });
  if (c.failed > 0) return t("dl.partial", { done: c.done, failed: c.failed });
  return t("dl.saved", { count: c.done });
}
