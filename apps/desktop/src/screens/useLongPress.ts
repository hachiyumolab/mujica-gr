// 指で使う端末の長押し。曲や行は「1 回押すと再生・開く」「長押しで選ぶ」にする（スマホの一覧の定番の操作）。
import { useRef } from "react";
import type { PointerEvent } from "react";

// マウスのように「乗せる」操作ができない端末（スマホ・タブレット）
export const TOUCH = typeof window !== "undefined" && !!window.matchMedia?.("(hover: none)").matches;

const HOLD_MS = 450; // 端末の長押し（約 500ms）より先に反応する
const MOVE_PX = 10; // これより動いたら、スクロールとみなす
const OWN_ACTION = "button, a, input, .group-thumb"; // ここは、それぞれの操作を優先する

// 長押しのあとに指を離しても、押した扱いにしない（開いたメニューがすぐ閉じたり、タイルが開いたりしないように）
function swallowRelease() {
  const end = (e: TouchEvent) => {
    if (e.type === "touchend" && e.cancelable) e.preventDefault();
    window.removeEventListener("touchend", end, true);
    window.removeEventListener("touchcancel", end, true);
  };
  window.addEventListener("touchend", end, { capture: true, passive: false });
  window.addEventListener("touchcancel", end, true);
}

export function useLongPress() {
  const fired = useRef(false);
  const cancel = useRef<() => void>(undefined);

  // ignore：ここから押し始めたときは、長押しにしない
  function start(event: PointerEvent, action: () => void, ignore = OWN_ACTION) {
    cancel.current?.();
    fired.current = false;
    if (event.pointerType !== "touch" || (event.target as Element).closest(ignore)) return;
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
      swallowRelease();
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
