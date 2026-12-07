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

// 右スワイプはキュー内の別の位置へ戻る操作。1 曲だけのときや再生前には行き先がない。
export function previousTrackPosition(pos: number, length: number, repeat: Repeat): number | null {
  if (pos < 0 || pos >= length || length < 2) return null;
  return stepOrder(pos, length, -1, repeat === "all");
}

// キューから removed 番目を外したあとの順番（外した添字を抜き、それより後ろの添字を 1 つ詰める）
export function withoutFromOrder(order: number[], removed: number): number[] {
  return order.filter((i) => i !== removed).map((i) => (i > removed ? i - 1 : i));
}

// リピートの切り替え：オフ → すべて → 1 曲 → オフ
export function nextRepeat(r: Repeat): Repeat {
  return r === "off" ? "all" : r === "all" ? "one" : "off";
}

// 順番の pos の次に、新しい添字をまとめて差し込む。何も流れていない（pos < 0）なら先頭に置く。
export function insertAfter(order: number[], pos: number, added: number[]): number[] {
  const at = Math.max(0, Math.min(pos + 1, order.length));
  return [...order.slice(0, at), ...added, ...order.slice(at)];
}

// 順番の中の id の曲を、target の曲の前（after なら後ろ）へ動かす。
// 動かせるのは、今の位置 pos より後ろの「次に再生」どうしだけ。動かせないときは、元の配列をそのまま返す。
export function moveInOrder(order: number[], pos: number, id: number, target: number, after: boolean): number[] {
  if (id === target || order.indexOf(id) <= pos || order.indexOf(target) <= pos) return order;
  const rest = order.filter((i) => i !== id);
  const at = rest.indexOf(target) + (after ? 1 : 0);
  const moved = [...rest.slice(0, at), id, ...rest.slice(at)];
  return moved.every((value, i) => value === order[i]) ? order : moved;
}

// 今の曲より後ろに、利用者が自分で足したり動かしたりした曲が残っているか。
// 残っているときだけ、別の曲を選んだときに「置き換えるか」を尋ねる（一覧を順に流しているだけなら、失うものがない）。
export function hasHandPicked<T>(queue: T[], order: number[], pos: number, picked: ReadonlySet<T>): boolean {
  return order.slice(pos + 1).some((i) => picked.has(queue[i]));
}

// 今の曲より後ろを、キューから取り除く（「次に再生」をすべて削除）。流し終えた曲と今の曲は残す。
// 取り除いた曲が、シャッフルの切り替えやリピートで戻ってこないように、曲の一覧そのものからも外す
export function dropUpcoming<T>(queue: T[], order: number[], pos: number): { queue: T[]; order: number[] } {
  const kept = order.slice(0, pos + 1);
  const indices = [...kept].sort((a, b) => a - b); // 元の並び順は変えない
  return { queue: indices.map((i) => queue[i]), order: kept.map((i) => indices.indexOf(i)) };
}
