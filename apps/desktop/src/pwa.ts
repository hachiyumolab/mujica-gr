// PWA ビルドだけ、画面と同じ配信元にある Mujica API を使う。
export const IS_PWA = import.meta.env?.MODE === "pwa";

export function setupPwa(): void {
  document.documentElement.dataset.pwa = "";
  if (import.meta.env.PROD && "serviceWorker" in navigator) {
    // アプリの画面を保存できなくても、オンラインでの再生は続けられる。
    void navigator.serviceWorker.register("/service-worker.js").catch(() => {});
  }
}
