// Android の「戻る」で、アプリが閉じる前に、開いている窓や画面を 1 つ戻す。
// 戻れるものがあるあいだ、ブラウザの履歴に 1 段だけ置いておき、その段が戻されたら代わりの操作をする。
// iPhone では使わない（左端を払う操作が、サイドバーを開く操作とぶつかる）。
import { useEffect, useRef } from "react";

const ANDROID = typeof navigator !== "undefined" && /Android/.test(navigator.userAgent);
const OVERLAY = "[role='dialog'], [role='alertdialog'], [role='menu']";

export function useAndroidBack(canBack: boolean, back: () => void) {
  const armed = useRef(false);
  const latest = useRef(back);
  latest.current = back;

  useEffect(() => {
    if (!ANDROID || !canBack || armed.current) return;
    window.history.pushState({ mujica: true }, "");
    armed.current = true;
  });

  useEffect(() => {
    if (!ANDROID) return;
    const onPop = () => {
      if (!armed.current) return;
      armed.current = false;
      // 窓やメニューが開いていれば、Esc と同じように閉じる
      if (document.querySelector(OVERLAY)) {
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        window.history.pushState({ mujica: true }, "");
        armed.current = true;
      } else latest.current();
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
}
