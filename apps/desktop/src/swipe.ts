// 2 本指の横スワイプの向きと、実行までの量（画面から切り離して、テストできるようにしている）。

// 指を動かした向き。right＝指を右へ（戻る・前の曲）、left＝指を左へ（進む・次の曲）
export type SwipeDir = "left" | "right";
export type SwipeProgress = { dir: SwipeDir; ratio: number };

// 横にこれだけ動いたら実行する（px。トラックパッドで、軽く払うくらいの量）
export const SWIPE_TRIGGER_PX = 120;
export const PLAYER_SWIPE_TRIGGER_PX = 64; // 曲送りは軽く払う動きでも届くようにする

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
