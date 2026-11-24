// デモ用の無音 WAV の形のテスト。実行: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { silentWavBytes } from "./silentWav.ts";

test("無音の WAV：ヘッダーと長さが 8kHz・8bit・モノラルの約束どおり", () => {
  const bytes = silentWavBytes(2);
  const view = new DataView(bytes.buffer);
  const text = (offset: number, n: number) => String.fromCharCode(...bytes.subarray(offset, offset + n));
  assert.equal(text(0, 4), "RIFF");
  assert.equal(text(8, 4), "WAVE");
  assert.equal(text(36, 4), "data");
  assert.equal(view.getUint16(20, true), 1); // PCM
  assert.equal(view.getUint16(22, true), 1); // モノラル
  assert.equal(view.getUint32(24, true), 8000);
  assert.equal(view.getUint16(34, true), 8);
  assert.equal(view.getUint32(40, true), 16000); // 2 秒分
  assert.equal(bytes.length, 44 + 16000);
  assert.equal(view.getUint32(4, true), 36 + 16000);
});

test("無音の WAV：データはすべて無音（8bit の 128）、短すぎる長さでも 1 フレーム以上", () => {
  const bytes = silentWavBytes(0);
  assert.equal(bytes.length, 45);
  assert.ok(bytes.subarray(44).every((b) => b === 128));
});
