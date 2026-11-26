// 再生の順番（シャッフル・リピート）のテスト。実行: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { insertAfter, keepThrough, nextRepeat, removeUpcomingAt, shuffledOrder, stepOrder, straightOrder, withoutFromOrder } from "./queue.ts";

// 決まった数を順に返す「乱数」（テストの結果を毎回同じにするため）
function fixedRandom(values: number[]) {
  let i = 0;
  return () => values[i++ % values.length];
}

test("順番：シャッフルなしは 0 から順に並ぶ", () => {
  assert.deepEqual(straightOrder(4), [0, 1, 2, 3]);
  assert.deepEqual(straightOrder(0), []);
});

test("シャッフル：選んだ曲が先頭で、全部の曲が 1 回ずつ入る", () => {
  const order = shuffledOrder(6, 3, fixedRandom([0.1, 0.9, 0.5, 0.3, 0.7]));
  assert.equal(order[0], 3);
  assert.equal(order.length, 6);
  assert.deepEqual([...order].sort((a, b) => a - b), [0, 1, 2, 3, 4, 5]);
});

test("シャッフル：乱数が変わると、2 曲目以降の並びが変わる", () => {
  const a = shuffledOrder(8, 0, fixedRandom([0.0]));
  const b = shuffledOrder(8, 0, fixedRandom([0.99]));
  assert.notDeepEqual(a, b);
});

test("シャッフル：空のキューは空、範囲外の先頭は付けない", () => {
  assert.deepEqual(shuffledOrder(0, 0), []);
  assert.equal(shuffledOrder(3, -1, fixedRandom([0.5])).length, 3);
});

test("曲送り：リピートなしは端で止まる（null）", () => {
  assert.equal(stepOrder(1, 3, 1, false), 2);
  assert.equal(stepOrder(2, 3, 1, false), null);
  assert.equal(stepOrder(0, 3, -1, false), null);
});

test("曲送り：すべてリピートは端から反対の端へ回る", () => {
  assert.equal(stepOrder(2, 3, 1, true), 0);
  assert.equal(stepOrder(0, 3, -1, true), 2);
  assert.equal(stepOrder(0, 0, 1, true), null);
});

test("曲を外したあとの順番：外した添字を抜き、後ろを 1 つ詰める", () => {
  assert.deepEqual(withoutFromOrder([2, 0, 3, 1], 1), [1, 0, 2]);
  assert.deepEqual(withoutFromOrder([0, 1, 2], 2), [0, 1]);
});

test("リピートの切り替え：オフ → すべて → 1 曲 → オフ", () => {
  assert.equal(nextRepeat("off"), "all");
  assert.equal(nextRepeat("all"), "one");
  assert.equal(nextRepeat("one"), "off");
});

test("次に再生：今の位置のすぐ後ろに差し込む", () => {
  assert.deepEqual(insertAfter([2, 0, 1], 0, 3), [2, 3, 0, 1]);
  assert.deepEqual(insertAfter([0, 1, 2], 2, 3), [0, 1, 2, 3]);
});

test("次に再生：何も流れていなければ先頭に置く", () => {
  assert.deepEqual(insertAfter([0, 1], -1, 2), [2, 0, 1]);
  assert.deepEqual(insertAfter([], -1, 0), [0]);
});

test("キューから外す：今の曲より後ろの 1 曲を外し、残りの添字を詰める", () => {
  // 順番 [2, 0, 3, 1] で今は 0 番目（キューの 2）。順番の 2 番目（キューの 3）を外す
  assert.deepEqual(removeUpcomingAt([2, 0, 3, 1], 0, 2), { removed: 3, order: [2, 0, 1] });
  // キューの 1 を外すと、後ろの添字（2・3）が 1 つずつ詰まる
  assert.deepEqual(removeUpcomingAt([2, 0, 3, 1], 0, 3), { removed: 1, order: [1, 0, 2] });
});

test("キューから外す：今の曲とそれより前、範囲の外は外さない", () => {
  assert.equal(removeUpcomingAt([0, 1, 2], 1, 1), null);
  assert.equal(removeUpcomingAt([0, 1, 2], 1, 0), null);
  assert.equal(removeUpcomingAt([0, 1, 2], 1, 3), null);
});

test("次に再生の消去：今の曲とそれより前を残し、残す添字を小さい順に詰める", () => {
  // 順番 [3, 1, 0, 2] で今は 1 番目（キューの 1）。残すのはキューの 3 と 1
  assert.deepEqual(keepThrough([3, 1, 0, 2], 1), { keep: [1, 3], order: [1, 0] });
  // 今が最後なら何も外さない
  assert.deepEqual(keepThrough([0, 1, 2], 2), { keep: [0, 1, 2], order: [0, 1, 2] });
});

test("次に再生の消去：何も流れていなければ、全部外す", () => {
  assert.deepEqual(keepThrough([0, 1], -1), { keep: [], order: [] });
});
