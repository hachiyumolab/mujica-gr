// ⌘＋ / ⌘− / ⌘0 での拡大・縮小を受け付ける（倍率は覚えておき、次に開いたときも同じ大きさにする）。
import { useEffect, useRef } from "react";
import { applyZoom, loadZoom, saveZoom, stepZoom, ZOOM_DEFAULT, zoomActionOf } from "./zoom";

export function useZoom(notify: (text: string) => void) {
  const notifyRef = useRef(notify);
  notifyRef.current = notify;

  useEffect(() => {
    if (!("__TAURI_INTERNALS__" in window)) return; // ブラウザで開いているときは、ブラウザ自身の拡大に任せる
    let zoom = loadZoom();
    if (zoom !== ZOOM_DEFAULT) void applyZoom(zoom);

    const onKey = (e: KeyboardEvent) => {
      const action = zoomActionOf(e);
      if (!action) return;
      e.preventDefault();
      zoom = action === "reset" ? ZOOM_DEFAULT : stepZoom(zoom, action === "in" ? 1 : -1);
      saveZoom(zoom);
      void applyZoom(zoom);
      notifyRef.current(`表示の大きさ ${Math.round(zoom * 100)}%`);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
