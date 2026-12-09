// 再生の順番（シャッフル・リピート）のテスト。実行: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { dropUpcoming, hasHandPicked, moveInOrder, insertAfter, nextRepeat, previousTrackPosition, shuffledOrder, stepOrder, straightOrder, withoutFromOrder } from "./queue.ts";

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

test("右スワイプ：前の位置に戻り、すべてリピートのときだけ先頭から末尾へ回る", () => {
  assert.equal(previousTrackPosition(2, 4, "one"), 1);
  assert.equal(previousTrackPosition(0, 4, "off"), null);
  assert.equal(previousTrackPosition(0, 4, "one"), null);
  assert.equal(previousTrackPosition(0, 4, "all"), 3);
  assert.equal(previousTrackPosition(0, 1, "all"), null);
  assert.equal(previousTrackPosition(-1, 4, "all"), null);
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
  assert.deepEqual(insertAfter([2, 0, 1], 0, [3, 4]), [2, 3, 4, 0, 1]);
  assert.deepEqual(insertAfter([0, 1, 2], 2, [3]), [0, 1, 2, 3]);
});

test("次に再生：何も流れていなければ先頭に置く", () => {
  assert.deepEqual(insertAfter([0, 1], -1, [2]), [2, 0, 1]);
  assert.deepEqual(insertAfter([], -1, [0]), [0]);
});

test("次に再生の曲を、別の曲の前や後ろへ動かせる", () => {
  const order = [0, 1, 2, 3, 4];
  assert.deepEqual(moveInOrder(order, 0, 4, 1, false), [0, 4, 1, 2, 3]);
  assert.deepEqual(moveInOrder(order, 0, 1, 3, true), [0, 2, 3, 1, 4]);
});

test("再生中より前の曲や、動かない位置への移動では、順番を変えない", () => {
  const order = [2, 0, 1, 3];
  assert.equal(moveInOrder(order, 1, 0, 3, false), order); // 再生中の曲は動かさない
  assert.equal(moveInOrder(order, 1, 3, 2, false), order); // 流し終えた曲の前へは入れない
  assert.equal(moveInOrder(order, 1, 3, 1, true), order); // もともと後ろにある
});

test("置き換えの確認は、自分で足した・動かした曲が次に残っているときだけ", () => {
  const queue = ["a", "b", "c"];
  const order = [0, 2, 1];
  assert.equal(hasHandPicked(queue, order, 0, new Set()), false); // 一覧を順に流しているだけ
  assert.equal(hasHandPicked(queue, order, 0, new Set(["b"])), true);
  assert.equal(hasHandPicked(queue, order, 2, new Set(["b"])), false); // 流し終えた（今の曲になった）
});

test("次に再生をすべて削除：今の曲までを、元の並びのまま残す", () => {
  // シャッフル中（c → a が流れ、このあと d, b）
  const rest = dropUpcoming(["a", "b", "c", "d"], [2, 0, 3, 1], 1);
  assert.deepEqual(rest.queue, ["a", "c"]);
  assert.deepEqual(rest.order.map((i) => rest.queue[i]), ["c", "a"]);
});
