// 再生ロジックのテスト。実行: npm test（Node 標準の node:test を使う）
import { test } from "node:test";
import assert from "node:assert/strict";
import { nextIndex, prevIndex, formatTime } from "./playback.ts";

test("次の曲：途中では1つ進み、最後では null", () => {
  assert.equal(nextIndex(0, 3), 1);
  assert.equal(nextIndex(1, 3), 2);
  assert.equal(nextIndex(2, 3), null);
});

test("次の曲：何も選ばれていなければ先頭、空の一覧なら null", () => {
  assert.equal(nextIndex(-1, 3), 0);
  assert.equal(nextIndex(-1, 0), null);
});

test("前の曲：途中では1つ戻り、先頭では null", () => {
  assert.equal(prevIndex(2, 3), 1);
  assert.equal(prevIndex(1, 3), 0);
  assert.equal(prevIndex(0, 3), null);
});

test("前の曲：何も選ばれていなければ null", () => {
  assert.equal(prevIndex(-1, 3), null);
  assert.equal(prevIndex(0, 0), null);
});

test("時間の表示：分と秒を 0 埋めする", () => {
  assert.equal(formatTime(0), "0:00");
  assert.equal(formatTime(9), "0:09");
  assert.equal(formatTime(214), "3:34");
  assert.equal(formatTime(3600), "60:00");
});

test("時間の表示：小数は切り捨て、負の値は 0:00", () => {
  assert.equal(formatTime(59.9), "0:59");
  assert.equal(formatTime(-5), "0:00");
});
