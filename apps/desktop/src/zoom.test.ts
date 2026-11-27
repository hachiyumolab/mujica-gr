import assert from "node:assert/strict";
import test from "node:test";
import { clampZoom, stepZoom, ZOOM_MAX, ZOOM_MIN, zoomActionOf } from "./zoom";

// テスト用のキー入力（⌘ を押している状態から、必要な項目だけ変えて使う）
const key = (over: Partial<Parameters<typeof zoomActionOf>[0]>) =>
  zoomActionOf({ key: "", code: "", metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, ...over });

test("拡大縮小：0.1 刻みで増減し、足し算の誤差を丸める", () => {
  assert.equal(stepZoom(1, 1), 1.1);
  assert.equal(stepZoom(1.1, 1), 1.2);
  assert.equal(stepZoom(1.2, -1), 1.1);
  assert.equal(stepZoom(1, -1), 0.9);
});

test("拡大縮小：下限と上限を超えない", () => {
  assert.equal(stepZoom(ZOOM_MAX, 1), ZOOM_MAX);
  assert.equal(stepZoom(ZOOM_MIN, -1), ZOOM_MIN);
  assert.equal(clampZoom(9), ZOOM_MAX);
  assert.equal(clampZoom(0.1), ZOOM_MIN);
});

test("拡大縮小：数でない値は等倍に戻す", () => {
  assert.equal(clampZoom(Number.NaN), 1);
  assert.equal(clampZoom(Number.POSITIVE_INFINITY), 1);
});

test("キー：US 配列の ⌘= と ⌘Shift+= は拡大、⌘- は縮小、⌘0 は元に戻す", () => {
  assert.equal(key({ key: "=", code: "Equal" }), "in");
  assert.equal(key({ key: "+", code: "Equal", shiftKey: true }), "in");
  assert.equal(key({ key: "-", code: "Minus" }), "out");
  assert.equal(key({ key: "0", code: "Digit0" }), "reset");
});

test("キー：日本語配列の ⌘Shift+;（+）は拡大、⌘- は縮小", () => {
  assert.equal(key({ key: "+", code: "Semicolon", shiftKey: true }), "in");
  assert.equal(key({ key: "-", code: "Minus" }), "out");
});

test("キー：テンキーの + - 0 も使える。Ctrl でも効く（Windows）", () => {
  assert.equal(key({ key: "+", code: "NumpadAdd" }), "in");
  assert.equal(key({ key: "-", code: "NumpadSubtract" }), "out");
  assert.equal(key({ key: "0", code: "Numpad0" }), "reset");
  assert.equal(key({ key: "+", code: "Equal", metaKey: false, ctrlKey: true }), "in");
});

test("キー：⌘ を押していない、Alt が一緒、関係ないキーは何もしない", () => {
  assert.equal(key({ key: "=", code: "Equal", metaKey: false }), null);
  assert.equal(key({ key: "=", code: "Equal", altKey: true }), null);
  assert.equal(key({ key: "a", code: "KeyA" }), null);
  assert.equal(key({ key: ";", code: "Semicolon" }), null); // Shift の無い ; は拡大ではない
});
