// ⌘＋ / ⌘− / ⌘0 での拡大・縮小を受け付ける（倍率は覚えておき、次に開いたときも同じ大きさにする）。
import { useEffect, useRef } from "react";
import { t } from "./i18n";
import { applyZoom, loadZoom, saveZoom, stepZoom, ZOOM_DEFAULT, zoomActionOf } from "./zoom";

export function useZoom(notify: (text: string) => void) {
  const notifyRef = useRef(notify);
  notifyRef.current = notify;

  useEffect(() => {
    if (!("__TAURI_INTERNALS__" in window)) return; // ブラウザで開いているときは、ブラウザ自身の拡大に任せる
    const first = loadZoom();
    if (first !== ZOOM_DEFAULT) void applyZoom(first);

    const onKey = (e: KeyboardEvent) => {
      const action = zoomActionOf(e);
      if (!action) return;
      e.preventDefault();
      // 設定画面からも変えられるので、いつも保存された値を読んでから動かす（手元の値がずれないように）
      const current = loadZoom();
      const zoom = action === "reset" ? ZOOM_DEFAULT : stepZoom(current, action === "in" ? 1 : -1);
      saveZoom(zoom);
      void applyZoom(zoom);
      notifyRef.current(t("zoom.notice", { value: Math.round(zoom * 100) }));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
