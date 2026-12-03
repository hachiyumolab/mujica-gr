import assert from "node:assert/strict";
import test from "node:test";
import { playerSwipeAxis, swipeDirection } from "./swipe";

test("スワイプ：指を右へ（deltaX が負）は right、左へ（正）は left", () => {
  assert.equal(swipeDirection(-150), "right");
  assert.equal(swipeDirection(150), "left");
});

test("曲送り：縦に少し動いて始まっても、横に払えば横スワイプになる", () => {
  assert.equal(playerSwipeAxis(0, 8), null);
  assert.equal(playerSwipeAxis(10, 11), null);
  assert.equal(playerSwipeAxis(18, 13), "horizontal");
  assert.equal(playerSwipeAxis(-18, -13), "horizontal");
});

test("曲送り：十分な縦移動があれば縦スクロールとして扱う", () => {
  assert.equal(playerSwipeAxis(7, 20), null);
  assert.equal(playerSwipeAxis(8, 26), "vertical");
});
