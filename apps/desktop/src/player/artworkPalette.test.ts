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

test("色の無い画像（白黒）は選ばない", () => {
  assert.equal(pickPalette(pixels([30, 30, 30, 500], [200, 200, 200, 500]), true), null);
});

test("ダークは明るく、ライトは少し深い色にする（光として見えるように）", () => {
  const source = pixels([30, 90, 200, 100]);
  const lightnessOf = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    return (Math.max(r, g, b) + Math.min(r, g, b)) / 2;
  };
  assert.ok(lightnessOf(pickPalette(source, true)![0]) > lightnessOf(pickPalette(source, false)![0]));
});
