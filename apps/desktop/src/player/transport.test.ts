// 再生の操作（シーク・前の曲）の判断のテスト。実行: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { clampSeek, previousAction, RESTART_SEC } from "./transport.ts";

test("シーク：曲の中の位置はそのまま使う", () => {
  assert.equal(clampSeek(42, 180), 42);
});

test("シーク：負の位置は頭（0）に、曲の長さを超える位置は終わりに収める", () => {
  assert.equal(clampSeek(-5, 180), 0);
  assert.equal(clampSeek(999, 180), 180);
});

test("シーク：長さが分からない（NaN・無限大）ときは上限を付けない", () => {
  assert.equal(clampSeek(999, NaN), 999);
  assert.equal(clampSeek(999, Infinity), 999);
});

test("シーク：位置が数でない（NaN・無限大）ときは頭に置く", () => {
  assert.equal(clampSeek(NaN, 180), 0);
  assert.equal(clampSeek(Infinity, 180), 0);
});

test("前の曲：少ししか聴いていなければ、前の曲へ行く", () => {
  assert.deepEqual(previousAction(RESTART_SEC - 1, 2), { kind: "load", pos: 2 });
  assert.deepEqual(previousAction(0, 0), { kind: "load", pos: 0 });
});

test("前の曲：聴き進んでいれば（しきい値より後）、前の曲へ行かず頭に戻す", () => {
  assert.deepEqual(previousAction(RESTART_SEC + 1, 2), { kind: "restart" });
});

test("前の曲：しきい値ちょうどは、まだ前の曲へ行く", () => {
  assert.deepEqual(previousAction(RESTART_SEC, 2), { kind: "load", pos: 2 });
});

test("前の曲：前の曲が無いときは、少ししか聴いていなくても頭に戻す", () => {
  assert.deepEqual(previousAction(0, null), { kind: "restart" });
});
