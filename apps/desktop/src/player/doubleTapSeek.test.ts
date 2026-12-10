import { test } from "node:test";
import assert from "node:assert/strict";
import { registerTap, sideOf } from "./doubleTapSeek";

test("画面の左 4 割は戻し、右 4 割は送り、まん中は何もしない", () => {
  assert.equal(sideOf(10, 400), "back");
  assert.equal(sideOf(160, 400), "back");
  assert.equal(sideOf(200, 400), null);
  assert.equal(sideOf(240, 400), "forward");
  assert.equal(sideOf(390, 400), "forward");
});

test("同じ側を短い間に 2 回押したときだけ送る。1 回・間が空いた・反対側は送らない", () => {
  const first = registerTap(null, "forward", 1000);
  assert.equal(first.seek, null);
  assert.equal(registerTap(first.memory, "forward", 1200).seek, "forward");
  assert.equal(registerTap(first.memory, "forward", 1500).seek, null);
  assert.equal(registerTap(first.memory, "back", 1200).seek, null);
  assert.equal(registerTap(first.memory, null, 1200).memory, null);
});

test("送ったあとは数え直す（3 回目だけでは送らず、4 回目でもう一度）", () => {
  const second = registerTap(registerTap(null, "back", 0).memory, "back", 100);
  const third = registerTap(second.memory, "back", 200);
  assert.equal(third.seek, null);
  assert.equal(registerTap(third.memory, "back", 300).seek, "back");
});
