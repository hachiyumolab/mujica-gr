// 再生画面のダブルタップで、10 秒の送り・戻し。左右のどこで、2 回続けて押したかを判断する（画面の要素には触らない）

export const DOUBLE_TAP_SEEK_SEC = 10;
const SIDE_RATIO = 0.4; // 左右それぞれ、画面の幅のこの割合まで（まん中は、何もしない）
const DOUBLE_TAP_MS = 320; // 2 回目を押すまでの時間

export type TapSide = "back" | "forward";
export type TapMemory = { side: TapSide; at: number } | null;

export function sideOf(x: number, width: number): TapSide | null {
  if (width <= 0) return null;
  if (x <= width * SIDE_RATIO) return "back";
  if (x >= width * (1 - SIDE_RATIO)) return "forward";
  return null;
}

/** 1 回のタップを覚える。同じ側を続けて 2 回押したら seek に側を返し、数え直す */
export function registerTap(memory: TapMemory, side: TapSide | null, at: number): { memory: TapMemory; seek: TapSide | null } {
  if (!side) return { memory: null, seek: null };
  if (memory && memory.side === side && at - memory.at <= DOUBLE_TAP_MS) return { memory: null, seek: side };
  return { memory: { side, at }, seek: null };
}
