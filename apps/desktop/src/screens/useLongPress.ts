// 指で使う端末の長押し。曲や行は「1 回押すと再生・開く」「長押しで選ぶ」にする（スマホの一覧の定番の操作）。
import { useRef } from "react";
import type { PointerEvent } from "react";

// マウスのように「乗せる」操作ができない端末（スマホ・タブレット）
export const TOUCH = typeof window !== "undefined" && !!window.matchMedia?.("(hover: none)").matches;

const HOLD_MS = 500;
const MOVE_PX = 10; // これより動いたら、スクロールとみなす
const OWN_ACTION = "button, a, input, .group-thumb"; // ここは、それぞれの操作を優先する

export function useLongPress() {
  const fired = useRef(false);
  const cancel = useRef<() => void>(undefined);

  function start(event: PointerEvent, action: () => void) {
    cancel.current?.();
    fired.current = false;
    if (event.pointerType !== "touch" || (event.target as Element).closest(OWN_ACTION)) return;
    const { clientX: x, clientY: y } = event;
    const move = (e: globalThis.PointerEvent) => {
      if (Math.hypot(e.clientX - x, e.clientY - y) > MOVE_PX) stop();
    };
    const stop = () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
    };
    const timer = window.setTimeout(() => {
      stop();
      fired.current = true;
      action();
    }, HOLD_MS);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
    cancel.current = stop;
  }

  // 直前の押しが長押しだったか（指を離したあとの「押した」を、二重に扱わないため）
  function consumed() {
    const value = fired.current;
    fired.current = false;
    return value;
  }

  return { start, consumed };
}
