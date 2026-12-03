// トラックパッドの 2 本指の横スワイプを、1 回の操作として受け取る（Safari や Finder の「戻る」と同じ感覚）。
//   ・横に一定の量だけ動いたら、1 回だけ実行する（指を離したあとの慣性の動きでは、もう一度実行しない）
//   ・横にスクロールできる場所（ホームの横に流れる列など）の上では、その場所のスクロールを優先する
//   ・縦のスクロールの途中では、実行しない
//   ・横の動きは既定の動き（画面全体がゴムのように伸びる）に渡さない
// 進み具合（0〜1）を返すので、画面上のフィードバックを指の動きに合わせられる。
import { useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { playerSwipeAxis, swipeDirection, PLAYER_SWIPE_TRIGGER_PX, SWIPE_TRIGGER_PX, type SwipeDir, type SwipeProgress } from "./swipe";

const IDLE_MS = 180; // この間 wheel が来なければ、ひとつのスワイプ（慣性の動きを含む）が終わったとみなす

// 横にスクロールできる場所や、手前の再生キューでは、その操作を優先する。
function keepsWheelInput(target: EventTarget | null, root: HTMLElement): boolean {
  for (let el = target instanceof Element ? target : null; el && el !== root; el = el.parentElement) {
    if (el.hasAttribute("data-swipe-ignore")) return true;
    const overflow = getComputedStyle(el).overflowX;
    if ((overflow === "auto" || overflow === "scroll") && el.scrollWidth > el.clientWidth + 1) return true;
  }
  return false;
}

type Options = {
  enabled: boolean;
  player?: boolean; // 曲送りでは短い横移動を受け付け、方向が決まるまで斜め入力を待つ
  canSwipe: (dir: SwipeDir) => boolean; // その向きに実行できるか（戻る先が無い、など）
  onSwipe: (dir: SwipeDir, before: SwipeProgress | null) => void;
};

export function useSwipe(ref: RefObject<HTMLElement | null>, options: Options) {
  const [progress, setProgress] = useState<SwipeProgress | null>(null);
  const { enabled, player } = options;
  const latest = useRef(options);
  latest.current = options;

  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    const triggerPx = player ? PLAYER_SWIPE_TRIGGER_PX : SWIPE_TRIGGER_PX;
    // ひとつのスワイプの間の状態
    let active = false;
    let blocked = false; // このスワイプでは実行しない（横スクロールの場所・縦のスクロール）
    let fired = false; // このスワイプで、もう実行した
    let dx = 0;
    let dy = 0;
    let horizontal = false;
    let before: SwipeProgress | null = null;
    let timer = 0;
    let hintTimer = 0;

    const reset = () => {
      active = false;
      blocked = false;
      fired = false;
      dx = 0;
      dy = 0;
      horizontal = false;
      before = null;
      setProgress(null);
    };

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) return; // ピンチ（タイルの大きさ）は別の操作
      window.clearTimeout(timer);
      timer = window.setTimeout(reset, IDLE_MS);
      if (!active) {
        active = true;
        blocked = keepsWheelInput(e.target, el);
      }
      if (blocked) return;
      // 入力機器によって wheel の単位は行やページになる。曲送りの距離はピクセルにそろえる。
      const unit = player ? e.deltaMode : 0;
      dx += e.deltaX * (unit === 2 ? el.clientWidth : unit === 1 ? 16 : 1);
      dy += e.deltaY * (unit === 2 ? el.clientHeight : unit === 1 ? 16 : 1);
      const axis = player && !horizontal ? playerSwipeAxis(dx, dy) : null;
      const vertical = player ? axis === "vertical" : Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 4;
      if (vertical) {
        blocked = true;
        setProgress(null);
        return;
      }
      if (player) {
        horizontal ||= axis === "horizontal";
        if (!horizontal) return;
      }
      if (e.deltaX === 0) return;
      e.preventDefault(); // 横の動きで、画面全体がゴムのように伸びないように
      if (fired) return;
      const dir = swipeDirection(dx);
      if (!latest.current.canSwipe(dir)) {
        before = null;
        setProgress(null);
        return;
      }
      const ratio = Math.min(1, Math.abs(dx) / triggerPx);
      setProgress({ dir, ratio });
      if (ratio >= 1) {
        fired = true;
        latest.current.onSwipe(dir, before);
        // 実行したときのフィードバックは、少しだけ見せてから消す
        hintTimer = window.setTimeout(() => setProgress(null), 160);
      } else {
        before = { dir, ratio };
      }
    };

    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", onWheel);
      window.clearTimeout(timer);
      window.clearTimeout(hintTimer);
    };
  }, [ref, enabled, player]);

  return progress;
}
