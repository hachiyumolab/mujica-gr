// CACHE と FILES は PWA のビルド時に、生成された画面のファイルに合わせて埋め込む。
const files = new Set(FILES);
const NAVIGATE_TIMEOUT_MS = 5000; // 画面を開くときに、新しい画面を待つ上限

self.addEventListener("install", (event) => {
  // 古い HTTP キャッシュを使わず、同じ版の HTML と各ファイルをまとめて保存する。
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES.map((path) => new Request(path, { cache: "reload" })))));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys
    .filter((key) => key.startsWith("mujica-pwa-") && key !== CACHE)
    .map((key) => caches.delete(key)))));
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (request.mode === "navigate" && (url.pathname === "/" || url.pathname === "/index.html")) {
    // オンラインなら新しい画面を開き、通信できないときは最後に保存した画面を開く。
    // つながってはいるのにサーバーへ届かないとき（VPN が切れているなど）は、通信がなかなか失敗しない。
    // 5 秒待っても返事が無ければ、保存した画面を開く（何も出ないまま待たせない）。
    event.respondWith((async () => {
      const cached = await caches.match("/index.html", { cacheName: CACHE });
      const fresh = fetch(request);
      if (!cached) return fresh;
      const late = new Promise((resolve) => setTimeout(() => resolve(cached), NAVIGATE_TIMEOUT_MS));
      return Promise.race([fresh.catch(() => cached), late]);
    })());
  } else if (files.has(url.pathname)) {
    event.respondWith(caches.match(request, { cacheName: CACHE }).then((cached) => cached ?? fetch(request)));
  }
  // API や音源、ジャケットはブラウザーの通常の通信に任せる。
});
