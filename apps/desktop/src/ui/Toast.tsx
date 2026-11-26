// 操作の結果を知らせる小さな通知（右下・プレーヤーの上）。アプリ全体で 1 つだけ出す。
// 新しい知らせが来たら置き換える（重ねると、どれが最新か分からなくなるため）。
// 数秒で消えるが、マウスを乗せているあいだは消さない（読み終わる前に消えないように）。
// sticky は、終わるまで出しておく途中経過（「送っています（3 / 12）」など）。
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { CloseIcon } from "../icons";

type ToastAction = { label: string; onClick: () => void };
type ToastOptions = { action?: ToastAction; sticky?: boolean; tone?: "error" };
type Toast = ToastOptions & { id: number; text: string };

type ToastApi = {
  notify: (text: string, options?: ToastOptions) => void;
  dismiss: () => void;
};

const ToastContext = createContext<ToastApi | null>(null);

const SHOW_MS = 4000; // ふつうの知らせを出しておく時間
const SHOW_WITH_ACTION_MS = 7000; // ボタン付きの知らせは、押す時間のぶん長く出す

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<Toast | null>(null);
  const [hovered, setHovered] = useState(false);
  const seq = useRef(0);

  const notify = useCallback((text: string, options: ToastOptions = {}) => {
    seq.current += 1;
    setToast({ id: seq.current, text, ...options });
  }, []);
  const dismiss = useCallback(() => setToast(null), []);

  // 少しすると消す（途中経過と、マウスを乗せているあいだは消さない）
  useEffect(() => {
    if (!toast || toast.sticky || hovered) return;
    const id = toast.id;
    const timer = window.setTimeout(
      () => setToast((t) => (t?.id === id ? null : t)),
      toast.action ? SHOW_WITH_ACTION_MS : SHOW_MS,
    );
    return () => window.clearTimeout(timer);
  }, [toast, hovered]);

  const api = useMemo(() => ({ notify, dismiss }), [notify, dismiss]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      {toast && (
        <div
          className={toast.tone === "error" ? "toast error" : "toast"}
          role={toast.tone === "error" ? "alert" : "status"}
          onMouseEnter={() => setHovered(true)}
          onMouseLeave={() => setHovered(false)}
        >
          <span className="toast-text">{toast.text}</span>
          {toast.action && (
            <button
              type="button"
              className="link"
              onClick={() => {
                toast.action?.onClick();
                setToast(null);
              }}
            >
              {toast.action.label}
            </button>
          )}
          <button type="button" className="toast-close" aria-label="通知を閉じる" title="閉じる" onClick={() => setToast(null)}>
            <CloseIcon />
          </button>
        </div>
      )}
    </ToastContext.Provider>
  );
}

// 通知を出す（どの画面からも使う）
export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (!api) throw new Error("useToast は ToastProvider の中で使ってください");
  return api;
}
