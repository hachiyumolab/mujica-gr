import assert from "node:assert/strict";
import test from "node:test";
import { swipeDirection } from "./swipe";

test("スワイプ：指を右へ（deltaX が負）は right、左へ（正）は left", () => {
  assert.equal(swipeDirection(-150), "right");
  assert.equal(swipeDirection(150), "left");
});
