// 2 本指の横スワイプの向きと、実行までの量（画面から切り離して、テストできるようにしている）。

// 指を動かした向き。right＝指を右へ（戻る・前の曲）、left＝指を左へ（進む・次の曲）
export type SwipeDir = "left" | "right";

// 横にこれだけ動いたら実行する（px。トラックパッドで、軽く払うくらいの量）
export const SWIPE_TRIGGER_PX = 120;

// 横の動きの合計から、指の向きを決める。
// macOS の標準（ナチュラルなスクロール）では、指を右へ動かすと deltaX は負になる（Safari の「戻る」と同じ向き）
export function swipeDirection(totalDeltaX: number): SwipeDir {
  return totalDeltaX < 0 ? "right" : "left";
}
