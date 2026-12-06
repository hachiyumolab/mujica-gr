// ジャケットから演出の 3 色を選ぶ処理を確かめる
import assert from "node:assert/strict";
import test from "node:test";
import { hslHex, pickPalette, toHsv } from "./artworkPalette";

// [r, g, b, 個数] の組から、RGBA の並びを作る
function pixels(...groups: [number, number, number, number][]): Uint8ClampedArray {
  const out: number[] = [];
  for (const [r, g, b, count] of groups) for (let i = 0; i < count; i += 1) out.push(r, g, b, 255);
  return Uint8ClampedArray.from(out);
}
const hueOf = (hex: string) => toHsv(parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16))[0];
const near = (a: number, b: number, tolerance: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b)) <= tolerance;

test("色の変換：赤・緑・青の色相と、HSL から #rrggbb", () => {
  assert.equal(toHsv(255, 0, 0)[0], 0);
  assert.equal(toHsv(0, 255, 0)[0], 120);
  assert.equal(toHsv(0, 0, 255)[0], 240);
  assert.equal(hslHex(0, 1, 0.5), "#ff0000");
  assert.equal(hslHex(240, 1, 0.5), "#0000ff");
});

test("多い色の順に、色相の離れた 3 色を選ぶ", () => {
  const palette = pickPalette(pixels([220, 40, 40, 500], [40, 60, 220, 300], [40, 200, 80, 200]), true);
  assert.ok(palette);
  assert.ok(near(hueOf(palette[0]), 0, 8), `1 色目 ${palette[0]}`);
  assert.ok(near(hueOf(palette[1]), 232, 10), `2 色目 ${palette[1]}`);
  assert.ok(near(hueOf(palette[2]), 135, 10), `3 色目 ${palette[2]}`);
});

test("灰色・白・黒は数えず、1 色しかなければ色相をずらして 3 色にする", () => {
  const palette = pickPalette(pixels([128, 128, 128, 900], [255, 255, 255, 400], [0, 0, 0, 400], [250, 150, 20, 100]), false);
  assert.ok(palette);
  const base = hueOf(palette[0]);
  assert.ok(near(base, 35, 8), `1 色目 ${palette[0]}`);
  assert.ok(near(hueOf(palette[1]), base - 45, 4) && near(hueOf(palette[2]), base + 45, 4));
});

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const lightnessOf = (hex: string) => {
  const [r, g, b] = channels(hex).map((v) => v / 255);
  return (Math.max(r, g, b) + Math.min(r, g, b)) / 2;
};
const chromaOf = (hex: string) => Math.max(...channels(hex)) - Math.min(...channels(hex));
const average = (palette: readonly string[]) => palette.reduce((sum, hex) => sum + lightnessOf(hex), 0) / palette.length;

test("白・灰色・黒のジャケットも、捨てずに白・灰色・黒っぽい 3 色にする（明るさはジャケットに合わせる）", () => {
  const white = pickPalette(pixels([245, 245, 248, 1000]), true)!;
  const gray = pickPalette(pixels([128, 128, 128, 1000]), true)!;
  const black = pickPalette(pixels([12, 12, 12, 1000]), true)!;
  assert.ok(white && gray && black);
  assert.ok(average(white) > 0.8, `白 ${white}`);
  assert.ok(average(white) > average(gray) && average(gray) > average(black));
  assert.ok(average(black) >= 0.35, `黒でも暗い背景で見える ${black}`); // ダークの背景に沈みきらない
  for (const palette of [white, gray, black]) for (const hex of palette) assert.ok(chromaOf(hex) <= 12, `色味は、ほんの少しだけ ${hex}`);
});

test("ライトでは、白いジャケットでも、明るい背景で見えなくならない灰色までにする", () => {
  const white = pickPalette(pixels([250, 250, 250, 1000]), false)!;
  const black = pickPalette(pixels([10, 10, 10, 1000]), false)!;
  assert.ok(average(white) <= 0.7, `白 ${white}`);
  assert.ok(average(black) <= 0.45 && average(white) > average(black), `黒 ${black}`);
});

test("青みがかった白は、青みを少し残した白にする", () => {
  const palette = pickPalette(pixels([225, 228, 245, 1000]), true)!;
  assert.ok(near(hueOf(palette[0]), 230, 15), `${palette[0]}`);
  assert.ok(chromaOf(palette[0]) > 0 && chromaOf(palette[0]) <= 30);
});

test("ほとんど灰色で、淡い色が少しあるだけのジャケットは灰色のまま。色のあるジャケットは、今までどおり鮮やか", () => {
  const mostlyGray = pickPalette(pixels([120, 120, 120, 950], [240, 170, 190, 50]), true)!;
  assert.ok(mostlyGray.every((hex) => chromaOf(hex) <= 40), `${mostlyGray}`);
  const vivid = pickPalette(pixels([220, 40, 40, 800], [40, 60, 220, 200]), true)!;
  assert.ok(chromaOf(vivid[0]) > 150, `${vivid[0]}`);
});

test("黒や白の地に、小さくても鮮やかな色があれば、その色を使う", () => {
  const onBlack = pickPalette(pixels([8, 8, 8, 900], [250, 210, 20, 50], [230, 30, 40, 50]), true)!;
  assert.ok(chromaOf(onBlack[0]) > 150 && chromaOf(onBlack[1]) > 150, `${onBlack}`);
  const onWhite = pickPalette(pixels([250, 250, 250, 900], [20, 150, 240, 100]), false)!;
  assert.ok(chromaOf(onWhite[0]) > 100 && near(hueOf(onWhite[0]), 205, 12), `${onWhite}`);
});

test("色の濃さが中ほどなら、鮮やかさを連続的に下げる（急に切り替わらない）", () => {
  const rank = (amount: number) => chromaOf(pickPalette(pixels([120, 120, 120, 1000 - amount], [230, 60, 60, amount]), true)![0]);
  const steps = [0, 10, 20, 30, 45, 60].map(rank);
  for (let i = 1; i < steps.length; i += 1) assert.ok(steps[i] >= steps[i - 1], `${steps}`);
  assert.ok(steps[0] < 20 && steps.at(-1)! > 150, `${steps}`);
});

test("透けている画素しかなければ選ばない", () => {
  assert.equal(pickPalette(Uint8ClampedArray.from([200, 200, 200, 0, 10, 10, 10, 20]), true), null);
});

test("ダークは明るく、ライトは少し深い色にする（光として見えるように）", () => {
  const source = pixels([30, 90, 200, 100]);
  const lightnessOf = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    return (Math.max(r, g, b) + Math.min(r, g, b)) / 2;
  };
  assert.ok(lightnessOf(pickPalette(source, true)![0]) > lightnessOf(pickPalette(source, false)![0]));
});
