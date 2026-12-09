// 次の曲のジャケットを前もって読み込んでおく（曲が変わった瞬間に、新しいジャケットを出せるように）。
// サーバーは大きさごとの縮小版を初めて頼まれたときに作るので、先に頼むと、その待ち時間も曲の変わり目から外せる。
// 読み込んだ画像はブラウザーが覚える（サーバーが、画像が変わるまで使い回してよいと伝えている）。

const KEEP = 8; // 読み込み中の画像を、捨てられないように持っておく数

const loading = new Map<string, HTMLImageElement>();

/** 画像を前もって読み込む。同じ URL は何度頼んでも 1 回だけ読む */
export function preloadImage(url: string | null | undefined): void {
  if (!url || typeof Image === "undefined" || loading.has(url)) return;
  if (loading.size >= KEEP) {
    const oldest = loading.keys().next().value;
    if (oldest !== undefined) loading.delete(oldest);
  }
  const image = new Image();
  image.decoding = "async";
  image.src = url;
  loading.set(url, image);
}
