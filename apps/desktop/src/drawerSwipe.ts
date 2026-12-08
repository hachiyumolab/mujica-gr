// スマホ幅のサイドバー（ドロワー）を、指の横の払いで開け閉めする。
//   ・閉じているとき：右へ払うと開く。ただし、画面の左ふちは OS の「戻る」の操作が使うので、そこから始めた払いは数えない
//   ・開いているとき：左へ払うと閉じる
//   ・斜めの動き（縦スクロール）や、横にスクロールできる場所・つまみ・入力欄の上では、反応しない
export const DRAWER_SWIPE_MIN_PX = 56; // これだけ横に動いたら、払いとみなす
export const DRAWER_SWIPE_EDGE_PX = 24; // 左ふち：OS の操作が使う範囲
const DIAGONAL_RATIO = 0.6; // 縦の動きが横の動きのこの割合を超えたら、縦スクロールとみなす

export type DrawerSwipe = "open" | "close" | null;

/** 指の動き（開始位置の x と、動いた量）から、ドロワーをどうするかを決める */
export function drawerSwipeOf(startX: number, dx: number, dy: number, open: boolean): DrawerSwipe {
  if (Math.abs(dx) < DRAWER_SWIPE_MIN_PX || Math.abs(dy) > Math.abs(dx) * DIAGONAL_RATIO) return null;
  if (!open && dx > 0 && startX >= DRAWER_SWIPE_EDGE_PX) return "open";
  if (open && dx < 0) return "close";
  return null;
}

// 横スクロールの列・つまみ・入力欄・窓など、その場所の操作を優先したい場所か。
// 下のプレーヤーの上では、横に払うと曲送りなので、サイドバーは開かない
const IGNORED = "[data-swipe-ignore], input, textarea, select, dialog, [aria-modal='true'], .player";
export function keepsTouch(target: EventTarget | null): boolean {
  for (let el = target instanceof Element ? target : null; el; el = el.parentElement) {
    if (el.matches(IGNORED)) return true;
    const overflow = getComputedStyle(el).overflowX;
    if ((overflow === "auto" || overflow === "scroll") && el.scrollWidth > el.clientWidth + 1) return true;
  }
  return false;
}
