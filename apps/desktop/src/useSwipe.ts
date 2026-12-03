// トラックパッドの 2 本指の横スワイプを、1 回の操作として受け取る（Safari や Finder の「戻る」と同じ感覚）。
//   ・横に一定の量だけ動いたら、1 回だけ実行する（指を離したあとの慣性の動きでは、もう一度実行しない）
//   ・横にスクロールできる場所（ホームの横に流れる列など）の上では、その場所のスクロールを優先する
//   ・縦のスクロールの途中では、実行しない
//   ・横の動きは既定の動き（画面全体がゴムのように伸びる）に渡さない
// 進み具合（0〜1）を返すので、画面の端に矢印を出して「もう少しで実行される」ことを見せられる。
import { useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { swipeDirection, SWIPE_TRIGGER_PX, type SwipeDir } from "./swipe";

const IDLE_MS = 180; // この間 wheel が来なければ、ひとつのスワイプ（慣性の動きを含む）が終わったとみなす

// 横にスクロールできる場所の中か（root の中だけを調べる）
function insideHorizontalScroller(target: EventTarget | null, root: HTMLElement): boolean {
  for (let el = target instanceof Element ? target : null; el && el !== root; el = el.parentElement) {
    const overflow = getComputedStyle(el).overflowX;
    if ((overflow === "auto" || overflow === "scroll") && el.scrollWidth > el.clientWidth + 1) return true;
  }
  return false;
}

type Options = {
  enabled: boolean;
  canSwipe: (dir: SwipeDir) => boolean; // その向きに実行できるか（戻る先が無い、など）
  onSwipe: (dir: SwipeDir) => void;
};

export function useSwipe(ref: RefObject<HTMLElement | null>, options: Options) {
  const [progress, setProgress] = useState<{ dir: SwipeDir; ratio: number } | null>(null);
  const latest = useRef(options);
  latest.current = options;

  useEffect(() => {
    const el = ref.current;
    if (!el || !options.enabled) return;
    // ひとつのスワイプの間の状態
    let active = false;
    let blocked = false; // このスワイプでは実行しない（横スクロールの場所・縦のスクロール）
    let fired = false; // このスワイプで、もう実行した
    let dx = 0;
    let dy = 0;
    let timer = 0;

    const reset = () => {
      active = false;
      blocked = false;
      fired = false;
      dx = 0;
      dy = 0;
      setProgress(null);
    };

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) return; // ピンチ（タイルの大きさ）は別の操作
      window.clearTimeout(timer);
      timer = window.setTimeout(reset, IDLE_MS);
      if (!active) {
        active = true;
        blocked = insideHorizontalScroller(e.target, el);
      }
      if (blocked) return;
      dx += e.deltaX;
      dy += e.deltaY;
      // 動き始めが縦向きなら、縦のスクロールとして扱い、このスワイプでは何もしない
      if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 4) {
        blocked = true;
        setProgress(null);
        return;
      }
      if (e.deltaX === 0) return;
      e.preventDefault(); // 横の動きで、画面全体がゴムのように伸びないように
      if (fired) return;
      const dir = swipeDirection(dx);
      if (!latest.current.canSwipe(dir)) {
        setProgress(null);
        return;
      }
      const ratio = Math.min(1, Math.abs(dx) / SWIPE_TRIGGER_PX);
      setProgress({ dir, ratio });
      if (ratio >= 1) {
        fired = true;
        latest.current.onSwipe(dir);
        // 実行したら、矢印は少しだけ見せてから消す
        window.setTimeout(() => setProgress(null), 160);
      }
    };

    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", onWheel);
      window.clearTimeout(timer);
    };
  }, [ref, options.enabled]);

  return progress;
}
