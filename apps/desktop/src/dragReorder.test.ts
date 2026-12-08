import assert from "node:assert/strict";
import { test } from "node:test";
import { dragDestination, dragScrollSpeed } from "./dragReorder";

test("つかんだ行の上下で、隣の行の中央を越えてから空きが移る", () => {
  const centers = [20, 60, 111, 160];
  const at = (y: number) => dragDestination(1, centers.length, y, (i) => centers[i]);
  assert.deepEqual([at(1), at(21), at(80), at(110), at(112), at(159), at(179)], [0, 1, 1, 1, 2, 2, 3]);
});

test("表の端に近いほどスクロールが速く、表の外では止まる", () => {
  const speed = (y: number) => dragScrollSpeed(y, 100, 500);
  assert.ok(speed(105) < speed(150) && speed(150) < 0);
  assert.ok(speed(495) > speed(450) && speed(450) > 0);
  assert.equal(speed(300), 0);
  assert.equal(speed(99), 0);
  assert.equal(speed(501), 0);
});
