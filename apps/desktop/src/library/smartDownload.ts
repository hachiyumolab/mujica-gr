// ダウンロード品質（F25）とスマートダウンロード（F26）の設定と、どの曲を保存する・消すかの決め方。
// 画面から切り離して、テストできるようにしている。数字の根拠は docs/download-spec.md。
import { useSyncExternalStore } from "react";
import { t } from "../i18n";

// ===== 設定（端末に保存。設定の画面とライブラリの画面で同じ値を使う）=====

export type DownloadQuality = "original" | "standard" | "saver";
export type DownloadPreferences = {
  quality: DownloadQuality; // 端末に保存するときの品質（再生の音質は streamQuality.ts）
  smart: boolean; // スマートダウンロード（はじめはオフ）
  smartCapGb: number; // 自動で保存した曲に使ってよい容量（GB）
};

// 読むたびに、今の言語の名前にする
export const QUALITY_LABELS: Record<DownloadQuality, string> = {
  get original() { return t("quality.original"); },
  get standard() { return t("quality.standard"); },
  get saver() { return t("quality.saver"); },
};
export const SMART_CAPS_GB = [1, 2, 5, 10];

const KEY = "mujica.downloadPreferences";
const DEFAULTS: DownloadPreferences = { quality: "original", smart: false, smartCapGb: 2 };

function read(): DownloadPreferences {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null");
    return {
      quality: saved?.quality === "standard" || saved?.quality === "saver" ? saved.quality : "original",
      smart: saved?.smart === true,
      smartCapGb: SMART_CAPS_GB.includes(saved?.smartCapGb) ? saved.smartCapGb : DEFAULTS.smartCapGb,
    };
  } catch {
    return DEFAULTS;
  }
}

let current: DownloadPreferences | null = null;
const listeners = new Set<() => void>();

export function getDownloadPreferences(): DownloadPreferences {
  current ??= read();
  return current;
}

export function setDownloadPreferences(next: DownloadPreferences) {
  current = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // 保存できない環境でも、開いている間は使える
  }
  listeners.forEach((listener) => listener());
}

// 設定が変わったら描き直す（設定の画面で変えると、ライブラリの画面にもすぐ効く）
export function useDownloadPreferences(): DownloadPreferences {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getDownloadPreferences,
  );
}

// 大きさの見せ方（設定の「データ」用）。容量の上限「2 GB」と同じく 1 GB = 1000 MB で数え、目安なので丸める
//   960,000,000 → 「960 MB」、4,600,000 → 「4.6 MB」、1,234,000,000 → 「1.2 GB」
export function sizeText(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  if (bytes >= 1e8) return `${Math.round(bytes / 1e7) * 10} MB`;
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(bytes >= 1e7 ? 0 : 1)} MB`;
  return `${Math.max(0, Math.round(bytes / 1e3))} KB`;
}

// 1 曲あたりの大きさの目安（4 分の曲。元の音質は 320kbps の MP3 として計算する）
export function estimateBytesPerSong(quality: DownloadQuality): number {
  const kbps = quality === "original" ? 320 : quality === "standard" ? 160 : 96;
  return (kbps * 1000 * 240) / 8;
}

// ===== スマートダウンロードの数字 =====

export const PREFETCH_AFTER_SEC = 10; // 再生を始めてから、先に保存し始めるまで（曲を次々に飛ばして試し聴きしているときに、無駄に保存しない）
export const PREFETCH_AHEAD = 3; // 何曲先まで保存しておくか（約 12 分ぶん。電波の切れ目をまたげる量）
export const PROTECT_AHEAD = 10; // 消さない、これから流れる曲の数
export const UNUSED_DAYS = 30; // 自動で保存してから、この日数のあいだ一度も聴いていない曲は消す
const DAY_MS = 24 * 60 * 60 * 1000;

// 先に保存する曲（サーバーの曲 ID）。これから流れる順に、まだ保存していない曲を count 曲まで
export function planPrefetch(upcoming: (string | null)[], saved: Set<string>, count = PREFETCH_AHEAD): string[] {
  const picked: string[] = [];
  for (const id of upcoming.slice(0, count)) {
    if (id && !saved.has(id) && !picked.includes(id)) picked.push(id);
  }
  return picked;
}

export type SavedEntry = {
  id: string; // サーバーの曲 ID
  origin: "manual" | "smart";
  savedAt: number; // 保存した時刻（UNIX 秒）
  bytes: number;
};

// 端末から消す、自動で保存した曲（サーバーの曲 ID）。
//   ・消してよいのは、自動で保存した曲だけ（自分で保存した曲は、絶対に消さない）
//   ・守る曲（今の曲とキューの次の 10 曲、マイブーム・マイベストの曲）は消さない
//   ・保存してから 30 日、一度も聴いていない曲は消す（「聴いた」は振り返りの再生回数と同じ、30 秒以上の再生）
//   ・自動で保存した曲の合計が上限を超えていたら、最後に聴いた（無ければ保存した）時刻が古い順に、上限までに収まるまで消す
export function planEviction(options: {
  entries: SavedEntry[];
  lastListenAt: (id: string) => number | undefined; // 最後に聴いた時刻（ミリ秒）
  protectedIds: Set<string>;
  now: number; // ミリ秒
  capBytes: number;
  unusedDays?: number;
}): string[] {
  const { entries, lastListenAt, protectedIds, now, capBytes, unusedDays = UNUSED_DAYS } = options;
  const smart = entries.filter((e) => e.origin === "smart");
  const lastUse = (e: SavedEntry) => Math.max(lastListenAt(e.id) ?? 0, e.savedAt * 1000);
  const remove = new Set<string>();
  // 30 日、一度も聴いていない曲
  for (const e of smart) {
    if (protectedIds.has(e.id)) continue;
    if (now - lastUse(e) >= unusedDays * DAY_MS) remove.add(e.id);
  }
  // 容量の上限
  let total = smart.filter((e) => !remove.has(e.id)).reduce((sum, e) => sum + e.bytes, 0);
  const candidates = smart
    .filter((e) => !remove.has(e.id) && !protectedIds.has(e.id))
    .sort((a, b) => lastUse(a) - lastUse(b));
  for (const e of candidates) {
    if (total <= capBytes) break;
    remove.add(e.id);
    total -= e.bytes;
  }
  return smart.filter((e) => remove.has(e.id)).map((e) => e.id);
}
