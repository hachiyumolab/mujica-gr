// ドロワーの払い操作（判定は drawerSwipe.ts）を、画面全体の指の動きにつなぐ。
import { useEffect, useRef } from "react";
import { drawerSwipeOf, keepsTouch } from "./drawerSwipe";

type Options = {
  enabled: boolean; // スマホ幅で、再生画面などが前面に無いとき
  open: boolean; // ドロワーが開いているか
  onOpen: () => void;
  onClose: () => void;
};

export function useDrawerSwipe(options: Options) {
  const latest = useRef(options);
  latest.current = options;
  const { enabled } = options;

  useEffect(() => {
    if (!enabled) return;
    let start: { x: number; y: number } | null = null;
    const onStart = (e: TouchEvent) => {
      start = e.touches.length === 1 && !keepsTouch(e.target) ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
    };
    const onEnd = (e: TouchEvent) => {
      const from = start;
      start = null;
      const t = e.changedTouches[0];
      if (!from || !t) return;
      const { open, onOpen, onClose } = latest.current;
      const action = drawerSwipeOf(from.x, t.clientX - from.x, t.clientY - from.y, open);
      if (action === "open") onOpen();
      else if (action === "close") onClose();
    };
    const onCancel = () => { start = null; };
    window.addEventListener("touchstart", onStart, { passive: true });
    window.addEventListener("touchend", onEnd, { passive: true });
    window.addEventListener("touchcancel", onCancel, { passive: true });
    return () => {
      window.removeEventListener("touchstart", onStart);
      window.removeEventListener("touchend", onEnd);
      window.removeEventListener("touchcancel", onCancel);
    };
  }, [enabled]);
}
