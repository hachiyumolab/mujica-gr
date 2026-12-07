// 一覧の見せ方（並び順・タイルの大きさ・表かタイルか）と、ドラッグでの範囲選択の計算。
// 画面から切り離して、テストできるようにしている。

import type { Sort, SortKey } from "./libraryData";
import { compareText, t } from "../i18n";
import type { MessageKey } from "../i18n/messages";

// ===== 並び順 =====
// 並び順は「何で並べるか（key）」と「向き（dir）」の 2 つで決める（デスクトップの定番）。

export type GridKind = "albums" | "artists" | "genres" | "playlists";
export type GroupSortKey = "artist" | "name" | "added" | "count" | "plays";
export type SortDir = "asc" | "desc";
export type GroupSort = { key: GroupSortKey; dir: SortDir };

// ページごとに選べる並び順（先頭がはじめの並び。今までの並びと同じにしてある）
export const GROUP_SORTS: Record<GridKind, { key: GroupSortKey; label: MessageKey }[]> = {
  albums: [
    { key: "artist", label: "sort.artist" },
    { key: "name", label: "sort.albumName" },
    { key: "added", label: "sort.added" },
    { key: "plays", label: "sort.plays" },
    { key: "count", label: "sort.count" },
  ],
  artists: [
    { key: "name", label: "sort.name" },
    { key: "added", label: "sort.added" },
    { key: "plays", label: "sort.plays" },
    { key: "count", label: "sort.count" },
  ],
  genres: [
    { key: "count", label: "sort.count" },
    { key: "name", label: "sort.name" },
    { key: "added", label: "sort.added" },
    { key: "plays", label: "sort.plays" },
  ],
  playlists: [
    { key: "name", label: "sort.name" },
    { key: "count", label: "sort.count" },
    { key: "added", label: "sort.created" },
  ],
};

// 「曲」のページの並び順（表の見出しを押す並べ替えと同じ値を使う。key が null は「標準」＝サーバーの並び）
export const SONG_SORTS: { key: SortKey | null; label: MessageKey }[] = [
  { key: null, label: "sort.default" },
  { key: "title", label: "sort.title" },
  { key: "artist", label: "sort.artist" },
  { key: "album", label: "sort.album" },
  { key: "genre", label: "sort.genre" },
  { key: "added", label: "sort.added" },
  { key: "plays", label: "sort.plays" },
  { key: "time", label: "sort.time" },
];

type AnyKey = GroupSortKey | SortKey;

// はじめの向き：日付と数は大きい順（新しい順・多い順）、それ以外は昇順
export function defaultDir(key: AnyKey): SortDir {
  return key === "added" || key === "count" || key === "plays" ? "desc" : "asc";
}

// 向きの言葉（メニューに出す）。何で並べるかによって、分かりやすい言い方にする
export function dirLabels(key: AnyKey): Record<SortDir, string> {
  switch (key) {
    case "added":
      return { asc: t("dir.oldest"), desc: t("dir.newest") };
    case "count":
    case "plays":
      return { asc: t("dir.fewest"), desc: t("dir.most") };
    case "time":
      return { asc: t("dir.shortest"), desc: t("dir.longest") };
    default:
      return { asc: t("dir.asc") + t("dir.ascHint"), desc: t("dir.desc") + t("dir.descHint") };
  }
}

// ボタンに出す短い向きの言葉（「昇順（A→Z）」→「昇順」）
export function shortDir(key: AnyKey, dir: SortDir): string {
  if (key === "added" || key === "count" || key === "plays" || key === "time") return dirLabels(key)[dir];
  return t(dir === "asc" ? "dir.asc" : "dir.desc");
}

// 向きのメニューの並び（はじめの向きを上にする：追加日なら「新しい順」が上）
export function dirOrder(key: AnyKey): SortDir[] {
  return defaultDir(key) === "asc" ? ["asc", "desc"] : ["desc", "asc"];
}

// 覚えておいた並び順が、そのページの選択肢にあるか（無ければ、はじめの並びに戻す）
export const isGroupSortFor = (kind: GridKind) => (v: unknown): v is GroupSort =>
  typeof v === "object" && v !== null &&
  GROUP_SORTS[kind].some((o) => o.key === (v as GroupSort).key) &&
  ((v as GroupSort).dir === "asc" || (v as GroupSort).dir === "desc");

// ページのはじめの並び順
export function firstGroupSort(kind: GridKind): GroupSort {
  const key = GROUP_SORTS[kind][0].key;
  return { key, dir: defaultDir(key) };
}

// 選んだタイルの言い方（「3 枚のアルバムを選択中」など）
export function selectedTilesLabel(kind: GridKind, count: number): string {
  return t(`select.${kind}`, { count });
}

// 文字の比べ方（数字は数として比べる）
const collator = { compare: compareText };

// 空の値（名前の無いジャンル、追加日の分からない曲など）は、どちらの向きでも最後に置く
const emptyLast = (x: string, y: string) => ((x === "") !== (y === "") ? (x === "" ? 1 : -1) : 0);

// まとまり（アルバム・アーティスト・ジャンル）を並べ替えた新しい配列を返す。同じ値どうしは名前の昇順
export function sortGroups<G>(
  groups: G[],
  sort: GroupSort,
  get: { name: (g: G) => string; artist?: (g: G) => string; added: (g: G) => string; count: (g: G) => number; plays?: (g: G) => number },
): G[] {
  const sign = sort.dir === "asc" ? 1 : -1;
  const byName = (a: G, b: G) => emptyLast(get.name(a), get.name(b)) || collator.compare(get.name(a), get.name(b));
  const primary = (a: G, b: G): number => {
    switch (sort.key) {
      case "artist":
        return sign * collator.compare(get.artist?.(a) ?? "", get.artist?.(b) ?? "");
      case "name":
        return emptyLast(get.name(a), get.name(b)) || sign * collator.compare(get.name(a), get.name(b));
      case "added":
        // 日時は「2026-11-26 15:52:13」の形なので、文字のまま比べられる
        return emptyLast(get.added(a), get.added(b)) || sign * get.added(a).localeCompare(get.added(b));
      case "count":
        return sign * (get.count(a) - get.count(b));
      case "plays":
        return sign * ((get.plays?.(a) ?? 0) - (get.plays?.(b) ?? 0));
    }
  };
  return [...groups].sort((a, b) => primary(a, b) || byName(a, b));
}

// 今の曲の並び順の、ボタンに出す名前（「追加日・新しい順」など）
export function songSortLabel(sort: Sort): string {
  if (sort === null) return t("sort.default");
  const label = SONG_SORTS.find((o) => o.key === sort.key)?.label;
  return `${label ? t(label) : ""}・${shortDir(sort.key, sort.dir)}`;
}

// ===== タイルの大きさ・表かタイルか（端末に覚えておく）=====

export type TileKind = GridKind | "songs";
export const TILE_MIN = 120;
export const TILE_MAX = 280;
export const TILE_DEFAULT = 160;

// 覚えておいた値を読む。読めない・おかしな値なら fallback（プライベートウィンドウなどで読めないこともある）
export function readPref<T>(key: string, fallback: T, valid: (v: unknown) => v is T): T {
  try {
    const raw = localStorage.getItem(`mujica.view.${key}`);
    if (raw === null) return fallback;
    const value: unknown = JSON.parse(raw);
    return valid(value) ? value : fallback;
  } catch {
    return fallback;
  }
}

export function writePref(key: string, value: unknown) {
  try {
    localStorage.setItem(`mujica.view.${key}`, JSON.stringify(value));
  } catch {
    // 覚えられなくても、今の画面ではそのまま使える
  }
}

export const isTileSize = (v: unknown): v is number => typeof v === "number" && v >= TILE_MIN && v <= TILE_MAX;

// 表のときの、行の左のジャケットの大きさ（下のスライダー・ピンチで変える。OS のリスト表示の「アイコンのサイズ」にあたる）
export const THUMB_MIN = 32;
export const THUMB_MAX = 80;
export const isThumbSize = (v: unknown): v is number => typeof v === "number" && v >= THUMB_MIN && v <= THUMB_MAX;

// 大きさを、範囲の中の 4px 刻みに丸める（ピンチやホイールで細かく動いたときに使う）
export function clampSize(size: number, min: number, max: number): number {
  if (!Number.isFinite(size)) return min;
  return Math.min(max, Math.max(min, Math.round(size / 4) * 4));
}

export function clampTileSize(size: number): number {
  return Number.isFinite(size) ? clampSize(size, TILE_MIN, TILE_MAX) : TILE_DEFAULT;
}

// ⌘ / Ctrl を押しながらのホイール（またはトラックパッドのピンチ）1 回で変える大きさ。
// マウスのホイールは 1 目盛りで deltaY が大きく（100 前後）届くので 12px ずつ、ピンチは細かく届くので、その量に合わせて変える。
// 上へ回す・指を広げる（deltaY が負）と大きく、下へ回す・指を閉じると小さく
export function wheelTileStep(deltaY: number): number {
  if (Math.abs(deltaY) >= 40) return -Math.sign(deltaY) * 12;
  return -deltaY * 1.5;
}

// スマホ幅では、ピンチで列の数を変える（指を広げると列が減ってタイルが大きく、閉じると増える）
export const COLS_MIN = 2;
export const COLS_MAX = 4;
export const isTileCols = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= COLS_MIN && v <= COLS_MAX;

export function pinchColumns(start: number, scale: number): number {
  if (!Number.isFinite(scale) || scale <= 0) return start;
  return Math.min(COLS_MAX, Math.max(COLS_MIN, Math.round(start / scale)));
}

// ===== ドラッグでの範囲選択（四角の計算）=====

export type Box = { left: number; top: number; right: number; bottom: number };

// 押した点と今の点から、四角を作る（どちら向きにドラッグしても同じ形になる）
export function boxFrom(a: { x: number; y: number }, b: { x: number; y: number }): Box {
  return { left: Math.min(a.x, b.x), top: Math.min(a.y, b.y), right: Math.max(a.x, b.x), bottom: Math.max(a.y, b.y) };
}

// 2 つの四角が重なっているか（少しでも触れていれば選ぶ。OS の範囲選択と同じ）
export function overlaps(a: Box, b: Box): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

// ===== 狭い表で、どの補助列を出すか =====
// 曲名（と、アルバムなどの名前）を最優先にし、表の実際の幅が足りなくなったら、読む頻度の低い補助列から省く。
// CSS で隠す（display: none）だけでは、table-layout: fixed の表は隠した列の幅を取ったままになり、
// 曲名が先に切れてしまう（WebView の種類によらず）。なので列そのものを描かない。width が 0（まだ測っていない）なら全部出す
export function trackColumns(width: number) {
  const fits = (min: number) => width === 0 || width >= min;
  return { genre: fits(860), album: fits(720), artist: fits(540), time: fits(400), num: fits(320) };
}

export function groupColumnVisible(id: string, width: number): boolean {
  // 合計時間を先に残し、ジャケットを最大にしても名前が読める幅で補助列を足す。
  const min: Record<string, number> = { plays: 880, added: 740, artist: 600, time: 400, albums: 540 };
  return width === 0 || width >= (min[id] ?? 0);
}
