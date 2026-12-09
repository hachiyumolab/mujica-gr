import assert from "node:assert/strict";
import test from "node:test";
import { seekPositionAt } from "./seekPosition.ts";

test("押した横位置が、そのまま曲の位置になる。バーの外は端で止まる", () => {
  assert.equal(seekPositionAt(150, 100, 200, 240), 60);
  assert.equal(seekPositionAt(40, 100, 200, 240), 0);
  assert.equal(seekPositionAt(999, 100, 200, 240), 240);
  assert.equal(seekPositionAt(150, 100, 0, 240), 0); // 隠れていて幅が無い
});
