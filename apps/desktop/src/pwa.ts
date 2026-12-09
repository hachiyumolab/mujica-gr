// PWA ビルドだけ、画面と同じ配信元にある Mujica API を使う。
export const IS_PWA = import.meta.env?.MODE === "pwa";

export function setupPwa(): void {
  document.documentElement.dataset.pwa = "";
  followThemeColor();
  if (import.meta.env.PROD && "serviceWorker" in navigator) {
    // アプリの画面を保存できなくても、オンラインでの再生は続けられる。
    void navigator.serviceWorker.register("/service-worker.js").catch(() => {});
  }
}

// iPhone の時計の帯などの色を、画面の地の色に合わせる（色合いを切り替えるたびに伝え直す）
function followThemeColor(): void {
  const root = document.documentElement;
  const meta = document.head.appendChild(document.createElement("meta"));
  meta.name = "theme-color";
  const apply = () => {
    meta.content = getComputedStyle(root).getPropertyValue("--bg").trim();
  };
  new MutationObserver(apply).observe(root, { attributes: true, attributeFilter: ["data-theme", "data-tone"] });
  apply();
}
