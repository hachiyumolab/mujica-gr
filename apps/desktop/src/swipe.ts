// 2 本指の横スワイプの向きと、実行までの量（画面から切り離して、テストできるようにしている）。

// 指を動かした向き。right＝指を右へ（戻る・前の曲）、left＝指を左へ（進む・次の曲）
export type SwipeDir = "left" | "right";
export type SwipeProgress = { dir: SwipeDir; ratio: number };

// 横にこれだけ動いたら実行する（px。トラックパッドで、軽く払うくらいの量）
export const SWIPE_TRIGGER_PX = 120;
export const PLAYER_SWIPE_TRIGGER_PX = 128;

// 表示を止める位置で距離も止める。確定できる距離に届いた操作は、戻しすぎても逆向きに送らない。
export function clampPlayerSwipe(deltaX: number, armedDirection: SwipeDir | null): number {
  const min = armedDirection === "left" ? 0 : -PLAYER_SWIPE_TRIGGER_PX;
  const max = armedDirection === "right" ? 0 : PLAYER_SWIPE_TRIGGER_PX;
  return Math.min(max, Math.max(min, deltaX));
}

// 途中でしきい値を超えても、確定は離したときの位置だけで決める。
export function playerSwipeAtRelease(deltaX: number): SwipeDir | null {
  return Math.abs(deltaX) >= PLAYER_SWIPE_TRIGGER_PX ? swipeDirection(deltaX) : null;
}

// プレーヤーでは斜めの出だしを保留し、はっきりした軸が分かった時点で固定する。
export function playerSwipeAxis(deltaX: number, deltaY: number): "horizontal" | "vertical" | null {
  const x = Math.abs(deltaX);
  const y = Math.abs(deltaY);
  if (x >= 12 && x >= y * 1.1) return "horizontal";
  if (y >= 24 && y >= x * 1.5) return "vertical";
  return null;
}

// 横の動きの合計から、指の向きを決める。
// macOS の標準（ナチュラルなスクロール）では、指を右へ動かすと deltaX は負になる（Safari の「戻る」と同じ向き）
export function swipeDirection(totalDeltaX: number): SwipeDir {
  return totalDeltaX < 0 ? "right" : "left";
}
