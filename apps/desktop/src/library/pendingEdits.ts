// サーバーにつながっていない間の、プレイリストの曲の変更（追加・取り外し・順番）を溜めておく。
// 溜めた変更は、画面にはすぐ反映し、サーバーにつながったら、サーバーの「そのときの最新」に当てて送る。
// 丸ごと上書きではなく差分（足した曲・外した曲）で当てるので、つながっていない間にほかの端末で変えた内容が消えない。
// 曲の ID は、すべてサーバー側の ID。

// base：最初に変更したときの、サーバーの曲の並び。desired：変更したあとの、いまの並び
export type PendingEdit = { base: string[]; desired: string[] };
export type PendingMap = Record<string, PendingEdit>; // サーバーのプレイリストの ID ごと

const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

// 溜めた変更を、サーバーの最新の曲の並び（current）に当てる。
//   ・その間にサーバー側が変わっていなければ（current = base）、変更後の並び（desired）をそのまま使う（順番の変更もそのまま通る）
//   ・変わっていれば、外した曲を除き、足した曲を最後に足す（順番の変更は諦めて、サーバーの並びを残す）
export function mergeEdit(edit: PendingEdit, current: string[]): string[] {
  if (same(edit.base, current)) return edit.desired;
  const desired = new Set(edit.desired);
  const base = new Set(edit.base);
  const removed = new Set(edit.base.filter((id) => !desired.has(id)));
  const added = edit.desired.filter((id) => !base.has(id));
  const kept = current.filter((id) => !removed.has(id));
  const have = new Set(kept);
  return [...kept, ...added.filter((id) => !have.has(id) && have.add(id))];
}

// 変更を記録する。最初の base は変えずに、いまの並び（desired）だけ新しくする。
// 元に戻って、base と同じになったら、記録を消す
export function recordEdit(map: PendingMap, playlistId: string, serverTracks: string[], desired: string[]): PendingMap {
  const base = map[playlistId]?.base ?? serverTracks;
  const next = { ...map };
  if (same(base, desired)) delete next[playlistId];
  else next[playlistId] = { base, desired };
  return next;
}

// ===== 端末への保存（接続先ごと。保存できない環境では、この回だけの記録になる） =====
const key = (baseUrl: string) => `mujica.pending.${baseUrl}`;

export function loadPending(baseUrl: string): PendingMap {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(key(baseUrl)) ?? "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: PendingMap = {};
    for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
      const v = value as Partial<PendingEdit> | null;
      if (v && Array.isArray(v.base) && Array.isArray(v.desired)) {
        out[id] = { base: v.base.filter((x) => typeof x === "string"), desired: v.desired.filter((x) => typeof x === "string") };
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function savePending(baseUrl: string, map: PendingMap): void {
  try {
    if (Object.keys(map).length === 0) localStorage.removeItem(key(baseUrl));
    else localStorage.setItem(key(baseUrl), JSON.stringify(map));
  } catch {
    // 保存できなくても、この回の画面の動きには関係しない
  }
}
