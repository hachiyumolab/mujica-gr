// ホーム画面のためのデータの計算（画面から切り離して、テストできるようにしている）。
//   ・最近聴いた曲の記録（端末のブラウザ側の保存領域に、参照先ごとに残す。サーバーには送らない）
//   ・最近追加したアルバム／最近聴いたアルバム
//   ・きょうの 1 枚（同じ日は同じアルバム、日が変わると変わる）
import type { Album, Track } from "./libraryData";

export const RECENT_MAX = 30; // 覚えておく「最近聴いた曲」の数

// 曲が入っているアルバムの鍵（groupAlbums と同じ形）
export function albumKeyOf(t: Track): string {
  return `${t.albumArtist}\u0000${t.album}`;
}

// 最近聴いた曲の ID の並びに、曲を足す（先頭が最新。すでにあれば先頭へ移す。多すぎれば古いものを捨てる）
export function pushRecent(ids: string[], id: string, max = RECENT_MAX): string[] {
  if (ids[0] === id) return ids;
  return [id, ...ids.filter((x) => x !== id)].slice(0, max);
}

// 最近聴いたアルバム（聴いた順。同じアルバムは 1 つにまとめる）
export function recentAlbums(albums: Album[], tracks: Track[], recentIds: string[], max: number): Album[] {
  const albumByKey = new Map(albums.map((a) => [a.key, a]));
  const trackById = new Map(tracks.map((t) => [t.id, t]));
  const out: Album[] = [];
  const seen = new Set<string>();
  for (const id of recentIds) {
    const t = trackById.get(id);
    if (!t) continue; // 消えた曲・別の参照先の曲は飛ばす
    const key = albumKeyOf(t);
    const album = albumByKey.get(key);
    if (!album || seen.has(key)) continue;
    seen.add(key);
    out.push(album);
    if (out.length >= max) break;
  }
  return out;
}

// 最近追加したアルバム（アルバムの中でいちばん新しい登録日時が新しい順。日時が無いアルバムは出さない）
export function newestAlbums(albums: Album[], tracks: Track[], max: number): Album[] {
  const addedById = new Map(tracks.map((t) => [t.id, t.addedAt]));
  const latest = (a: Album) => a.trackIds.reduce((m, id) => ((addedById.get(id) ?? "") > m ? (addedById.get(id) ?? "") : m), "");
  return albums
    .map((album, order) => ({ album, at: latest(album), order }))
    .filter((x) => x.at !== "")
    .sort((x, y) => (x.at < y.at ? 1 : x.at > y.at ? -1 : x.order - y.order)) // 同じ日時なら元の並び
    .slice(0, max)
    .map((x) => x.album);
}

// 日付（「2026-11-27」の形）から、いつも同じ数を作る（日付が同じなら同じ、変わると別の数）
function hashOf(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// きょうの 1 枚。ジャケットのあるアルバムの中から選ぶ（無ければ全部の中から）。アルバムが無ければ null
export function albumOfTheDay(albums: Album[], day: string): Album | null {
  const withCover = albums.filter((a) => a.coverTrackId !== null);
  const pool = withCover.length > 0 ? withCover : albums;
  if (pool.length === 0) return null;
  return pool[hashOf(day) % pool.length];
}

// 端末の今日の日付（「2026-11-27」の形。日付の切り替わりは端末の時計に合わせる）
export function todayKey(now = new Date()): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

// ===== 最近聴いた曲の保存（参照先ごと。保存できない環境では、その回だけの記録になる） =====
const recentKey = (mode: string) => `mujica.recent.${mode}`;

export function loadRecent(mode: string): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(recentKey(mode)) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string").slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

export function saveRecent(mode: string, ids: string[]): void {
  try {
    localStorage.setItem(recentKey(mode), JSON.stringify(ids));
  } catch {
    // 保存できなくても、画面の動きには関係しない
  }
}
