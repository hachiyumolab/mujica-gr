// ジャケット画像から、演出に使う 3 色を取り出す。標準スキンの D.P.G.K.モードで、球体・ビーム・星雲の色にする。
// プレーヤーの「ジャケットの色を淡く重ねる」（PlayerArtworkBackground）は画像をぼかして見せるだけなので、
// canvas に描く演出のために、同じ画像を小さく描いて色の値を測る。
// サーバーのジャケットは、画面から直接読むと CORS で画素を読めない（サーバーが読ませてよいと知らせていない）ので、
// アプリ（Tauri）では Rust 側に取ってきてもらい、手元の画像として測る。色の無い画像（白黒）・読めない画像なら null
// （呼び出し側がスキンの色に戻す）。
import { invoke, isTauri } from "@tauri-apps/api/core";

export type Palette = readonly [string, string, string];

const SIZE = 32; // 画像を、この大きさに縮めて測る
const HUE_BINS = 12; // 色相を 30° ずつに分ける
const MIN_SATURATION = 0.18; // これより色の薄い画素（灰色・白・黒）は数えない
const MIN_VALUE = 0.15;
const MIN_HUE_GAP = 40; // 3 色は、色相をこれ以上離す（似た色ばかりにならないように）

/** 0〜255 の RGB を、色相（0〜360）・彩度・明度（0〜1）にする */
export function toHsv(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b) / 255;
  const min = Math.min(r, g, b) / 255;
  const delta = max - min;
  let hue = 0;
  if (delta > 0) {
    const [rr, gg, bb] = [r / 255, g / 255, b / 255];
    if (max === rr) hue = 60 * (((gg - bb) / delta) % 6);
    else if (max === gg) hue = 60 * ((bb - rr) / delta + 2);
    else hue = 60 * ((rr - gg) / delta + 4);
  }
  return [(hue + 360) % 360, max === 0 ? 0 : delta / max, max];
}

/** 色相・彩度・明るさ（HSL）から "#rrggbb" を作る */
export function hslHex(hue: number, saturation: number, lightness: number): string {
  const c = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = lightness - c / 2;
  const [r, g, b] = hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0] : hue < 180 ? [0, c, x] : hue < 240 ? [0, x, c] : hue < 300 ? [x, 0, c] : [c, 0, x];
  return `#${[r, g, b].map((v) => Math.round((v + m) * 255).toString(16).padStart(2, "0")).join("")}`;
}

const hueGap = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));

/**
 * 画素（RGBA の並び）から 3 色を選ぶ。色の多い順に、色相の離れた 3 つ。足りなければ、いちばん多い色の色相をずらして作る。
 * 光として描くので、ダークでは明るく鮮やかに、ライトでは少し深くする（明るさは揃え、色相と鮮やかさを残す）
 */
export function pickPalette(pixels: ArrayLike<number>, dark: boolean): Palette | null {
  const weight = new Float64Array(HUE_BINS);
  const hueSum = new Float64Array(HUE_BINS * 2); // 色相の平均は、円の上で取る（cos・sin）
  const saturationSum = new Float64Array(HUE_BINS);
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue; // 透けている画素は数えない
    const [hue, saturation, value] = toHsv(pixels[i], pixels[i + 1], pixels[i + 2]);
    if (saturation < MIN_SATURATION || value < MIN_VALUE) continue;
    const bin = Math.floor(hue / (360 / HUE_BINS)) % HUE_BINS;
    const w = saturation * value;
    weight[bin] += w;
    hueSum[bin * 2] += Math.cos((hue * Math.PI) / 180) * w;
    hueSum[bin * 2 + 1] += Math.sin((hue * Math.PI) / 180) * w;
    saturationSum[bin] += saturation * w;
  }
  const total = weight.reduce((sum, w) => sum + w, 0);
  if (total <= 0) return null;
  const order = Array.from({ length: HUE_BINS }, (_, bin) => bin).filter((bin) => weight[bin] > total * 0.04).sort((a, b) => weight[b] - weight[a]);
  const picked: { hue: number; saturation: number }[] = [];
  for (const bin of order) {
    const hue = ((Math.atan2(hueSum[bin * 2 + 1], hueSum[bin * 2]) * 180) / Math.PI + 360) % 360;
    if (picked.some((p) => hueGap(p.hue, hue) < MIN_HUE_GAP)) continue;
    picked.push({ hue, saturation: saturationSum[bin] / weight[bin] });
    if (picked.length === 3) break;
  }
  if (!picked.length) return null;
  const base = picked[0];
  for (const shift of [-45, 45]) if (picked.length < 3) picked.push({ hue: (base.hue + shift + 360) % 360, saturation: base.saturation });
  const lightness = dark ? 0.62 : 0.46;
  // 鮮やかさは 8 割以上にする（ジャケットのくすんだ色のままだと、標準の色との違いがわかりにくい）
  return picked.map(({ hue, saturation }) => hslHex(hue, Math.max(0.8, Math.min(1, saturation + 0.3)), lightness)) as unknown as Palette;
}

// 測った結果を覚える（同じジャケットは測り直さない）
const cache = new Map<string, Palette | null>();
const MAX_CACHE = 48;

// サーバーのジャケットの URL（…/api/v1/library/tracks/<曲ID>/cover）
const SERVER_COVER = /^(https?:\/\/[^?#]+)\/api\/v1\/library\/tracks\/([^/?#]+)\/cover$/;

/** ジャケットの URL から 3 色を測る。読めなければ null */
export async function loadArtworkPalette(src: string, dark: boolean): Promise<Palette | null> {
  const key = `${dark ? "d" : "l"}:${src}`;
  if (cache.has(key)) return cache.get(key) ?? null;
  const server = isTauri() ? SERVER_COVER.exec(src) : null;
  if (!server) return measure(src, key, dark);
  // アプリでは、Rust 側に画像の中身を取ってきてもらい、手元の画像（blob:）にして測る
  let local: string | null = null;
  try {
    const data = await invoke<ArrayBuffer>("mujica_cover_for_palette", { baseUrl: server[1], id: decodeURIComponent(server[2]) });
    local = URL.createObjectURL(new Blob([data]));
    return await measure(local, key, dark);
  } catch {
    return remember(key, null); // 取れなかった（サーバーにつながらない・画像でない）
  } finally {
    if (local) URL.revokeObjectURL(local);
  }
}

function remember(key: string, palette: Palette | null): Palette | null {
  if (cache.size >= MAX_CACHE) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, palette);
  return palette;
}

// 画像を読み込み、小さく描いて色を測る
function measure(src: string, key: string, dark: boolean): Promise<Palette | null> {
  return new Promise((resolve) => {
    const image = new Image();
    // 別のサーバーの画像は、CORS の許可があれば画素を読める（許可が無ければ読み込みに失敗するので、null）
    if (!/^(blob:|data:)/.test(src)) image.crossOrigin = "anonymous";
    image.decoding = "async";
    const done = (palette: Palette | null) => resolve(remember(key, palette));
    image.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = SIZE;
        canvas.height = SIZE;
        const g = canvas.getContext("2d", { willReadFrequently: true });
        if (!g) return done(null);
        g.drawImage(image, 0, 0, SIZE, SIZE);
        done(pickPalette(g.getImageData(0, 0, SIZE, SIZE).data, dark));
      } catch {
        done(null); // 画素を読めない画像
      }
    };
    image.onerror = () => done(null);
    image.src = src;
  });
}
