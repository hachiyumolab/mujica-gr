// 表示の大きさ（⌘＋ / ⌘− / ⌘0 で、アプリ全体を拡大・縮小する）。
// 文字の大きさを px で決めているため、OS の「文字を大きく」が効かない。見やすさのために、アプリ側で大きさを変えられるようにする。
import { getCurrentWebview } from "@tauri-apps/api/webview";

export const ZOOM_MIN = 0.8;
export const ZOOM_MAX = 1.5;
export const ZOOM_STEP = 0.1;
export const ZOOM_DEFAULT = 1;
const ZOOM_KEY = "mujica.zoom";

// 倍率を範囲内に収める（0.1 刻みの足し引きで出る、1.2000000000000002 のような誤差も丸める）
export function clampZoom(factor: number): number {
  if (!Number.isFinite(factor)) return ZOOM_DEFAULT;
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(factor * 100) / 100));
}

// 1 段階、大きく（dir = 1）または小さく（dir = -1）する
export function stepZoom(current: number, dir: 1 | -1): number {
  return clampZoom(current + dir * ZOOM_STEP);
}

export type ZoomAction = "in" | "out" | "reset";

// 押されたキーが、拡大・縮小・元に戻すのどれか（どれでもなければ null）。
// ⌘ を押しながらの操作だけを見る。「+」は US 配列では ⌘= または ⌘Shift+=、日本語配列では ⌘Shift+; で打つので、キーの位置（code）でも見分ける
export function zoomActionOf(e: Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">): ZoomAction | null {
  if (!(e.metaKey || e.ctrlKey) || e.altKey) return null;
  if (e.key === "+" || e.code === "Equal" || e.code === "NumpadAdd" || (e.code === "Semicolon" && e.shiftKey)) return "in";
  if (e.code === "Minus" || e.code === "NumpadSubtract" || e.key === "-") return "out";
  if (e.key === "0" || e.code === "Digit0" || e.code === "Numpad0") return "reset";
  return null;
}

// 前回の倍率（無ければ等倍）
export function loadZoom(): number {
  try {
    const saved = Number(localStorage.getItem(ZOOM_KEY));
    return saved > 0 ? clampZoom(saved) : ZOOM_DEFAULT;
  } catch {
    return ZOOM_DEFAULT;
  }
}

export function saveZoom(factor: number): void {
  try {
    localStorage.setItem(ZOOM_KEY, String(factor));
  } catch {
    // 保存できなくても、この回の表示には関係しない
  }
}

// アプリの画面（WebView）に倍率を反映する。ブラウザで開いているとき（Tauri の外）は、ブラウザ自身の拡大に任せる
export async function applyZoom(factor: number): Promise<boolean> {
  if (!("__TAURI_INTERNALS__" in window)) return false;
  try {
    await getCurrentWebview().setZoom(factor);
    return true;
  } catch {
    return false;
  }
}
