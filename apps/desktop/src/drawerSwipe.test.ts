import assert from "node:assert/strict";
import test from "node:test";
import { drawerSwipeOf } from "./drawerSwipe";

test("ドロワーの払い：閉じているとき、右へ十分動けば開く", () => {
  assert.equal(drawerSwipeOf(120, 90, 10, false), "open");
});

test("ドロワーの払い：開いているとき、左へ十分動けば閉じる", () => {
  assert.equal(drawerSwipeOf(200, -90, 8, true), "close");
});

test("ドロワーの払い：動きが短い・斜め・逆向きなら何もしない", () => {
  assert.equal(drawerSwipeOf(120, 30, 0, false), null); // 短い
  assert.equal(drawerSwipeOf(120, 90, 80, false), null); // 縦スクロール
  assert.equal(drawerSwipeOf(120, -90, 0, false), null); // 閉じているときの左払い
  assert.equal(drawerSwipeOf(200, 90, 0, true), null); // 開いているときの右払い
});

test("ドロワーの払い：画面の左ふち（OS の戻る）から始めた右払いでは開かない", () => {
  assert.equal(drawerSwipeOf(6, 120, 0, false), null);
  assert.equal(drawerSwipeOf(24, 120, 0, false), "open");
});
