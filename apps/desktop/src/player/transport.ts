// 再生の操作（シーク・前の曲）の判断を決める小さな関数。プレーヤー（PlayerContext）から使う。
// 音声の要素やキューに触らないので、そのままテストできる。

export const RESTART_SEC = 3; // 「前の曲」を押したとき、ここより進んでいれば曲の頭に戻すだけにする

// シークする位置を、0 から曲の長さまでに収める。長さが分からない（NaN・無限大）ときは上限を付けない。
// 位置そのものが数でないときは、頭（0）に置く。
export function clampSeek(sec: number, duration: number): number {
  if (!Number.isFinite(sec)) return 0;
  const max = Number.isFinite(duration) ? duration : Infinity;
  return Math.max(0, Math.min(sec, max));
}

// 「前の曲」を押したときの動き。
// 少しでも聴き進めていれば（RESTART_SEC より後）、前の曲へ行かずに今の曲の頭に戻す。
// 前の曲が無いとき（target が null）も、頭に戻す。それ以外は、前の曲（target の位置）を読み込む。
export type PreviousAction = { kind: "restart" } | { kind: "load"; pos: number };

export function previousAction(currentTime: number, target: number | null): PreviousAction {
  if (currentTime > RESTART_SEC || target === null) return { kind: "restart" };
  return { kind: "load", pos: target };
}
