// 再生の順番（シャッフル・リピート）を決める小さな関数。プレーヤー（PlayerContext）から使う。
// 「順番」は、キューの添字を流す順に並べた配列。シャッフルしていなければ [0, 1, 2, …] のまま。
import { nextIndex, prevIndex } from "../screens/playback";

export type Repeat = "off" | "all" | "one";

// 0 から length-1 までを順に並べた順番（シャッフルなし）
export function straightOrder(length: number): number[] {
  return Array.from({ length }, (_, i) => i);
}

// first を先頭にし、残りをばらばらに並べた順番（シャッフルあり）。
// random は 0 以上 1 未満の数を返す関数（テストでは決まった値を返す関数を渡す）。
export function shuffledOrder(length: number, first: number, random: () => number = Math.random): number[] {
  if (length <= 0) return [];
  const rest = straightOrder(length).filter((i) => i !== first);
  // フィッシャー–イェーツのシャッフル（どの並びも同じ確率で出る）
  for (let i = rest.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  return first >= 0 && first < length ? [first, ...rest] : rest;
}

// 順番の中で、pos から dir の向きに 1 つ進めた位置。端で止まるなら null。
// wrap が真（すべてリピート）なら、端から反対の端へ回る。
export function stepOrder(pos: number, length: number, dir: 1 | -1, wrap: boolean): number | null {
  const target = dir === 1 ? nextIndex(pos, length) : prevIndex(pos, length);
  if (target !== null || !wrap || length <= 0) return target;
  return dir === 1 ? 0 : length - 1;
}

// キューから removed 番目を外したあとの順番（外した添字を抜き、それより後ろの添字を 1 つ詰める）
export function withoutFromOrder(order: number[], removed: number): number[] {
  return order.filter((i) => i !== removed).map((i) => (i > removed ? i - 1 : i));
}

// リピートの切り替え：オフ → すべて → 1 曲 → オフ
export function nextRepeat(r: Repeat): Repeat {
  return r === "off" ? "all" : r === "all" ? "one" : "off";
}

// 順番の pos の次に、新しい添字 added を差し込む（「次に再生」）。何も流れていない（pos < 0）なら先頭に置く。
export function insertAfter(order: number[], pos: number, added: number): number[] {
  const at = Math.max(0, Math.min(pos + 1, order.length));
  return [...order.slice(0, at), added, ...order.slice(at)];
}

// 順番の p 番目の曲をキューから外す（キューの一覧の「×」）。外すキューの添字と、詰めたあとの順番を返す。
// 外せるのは、今の曲（cur 番目）より後ろだけ。範囲の外や、今の曲とそれより前なら null。
// キューからも外すので、シャッフルを切り替えて順番を作り直しても、外した曲は戻ってこない。
export function removeUpcomingAt(order: number[], cur: number, p: number): { removed: number; order: number[] } | null {
  if (p <= cur || p < 0 || p >= order.length) return null;
  const removed = order[p];
  return { removed, order: withoutFromOrder(order, removed) };
}

// 今の曲（cur 番目）より後ろを全部外す（「次に再生」の消去）。
// 残すキューの添字（小さい順。キューをこの順に詰める）と、詰めたあとの順番を返す。
// 今の曲とそれより前（前の曲で戻れる曲）は残す。何も流れていない（cur < 0）なら、全部外す。
export function keepThrough(order: number[], cur: number): { keep: number[]; order: number[] } {
  const kept = order.slice(0, Math.max(0, cur + 1));
  const keep = [...kept].sort((a, b) => a - b);
  const renumber = new Map(keep.map((old, i) => [old, i] as const));
  return { keep, order: kept.map((i) => renumber.get(i) as number) };
}
