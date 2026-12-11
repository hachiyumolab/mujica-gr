// アプリが見えているか。D.P.G.K.モードの描画は、見えていない間は休ませる（電池と発熱のため）。
//   ・ページが隠れた（スマホでほかのアプリへ・画面を消した、Mac で最小化など）：document.hidden
//   ・デスクトップ版の窓が最小化・ほかの仮想デスクトップにある：Rust 側の見張り（window_presence.rs）からの合図
// iPad の Split View のように、横に並べて見えている間は止めない。フォーカスを失っただけでも止めない。
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

let windowHidden = false;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

if (isTauri()) {
  void listen<boolean>("window-hidden", (event) => {
    windowHidden = event.payload === true;
    notify();
  }).catch(() => {});
}

/** アプリが見えていないか */
export function appHidden(): boolean {
  return document.hidden || windowHidden;
}

/** 見えている・いないが変わったら呼ぶ。戻り値で解除する */
export function watchAppVisibility(listener: () => void): () => void {
  listeners.add(listener);
  document.addEventListener("visibilitychange", listener);
  return () => {
    listeners.delete(listener);
    document.removeEventListener("visibilitychange", listener);
  };
}
