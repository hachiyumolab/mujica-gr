// 重ねたジャケットの置き方を確かめる
import { test } from "node:test";
import assert from "node:assert/strict";
import { SPREAD_REACH, stackLayout, type StackCard } from "./coverStack.ts";

// 並べたときのカードの中心と大きさ（タイルの割合）を、置き方から計算し直す
const spreadOf = (c: StackCard) => ({
  x: c.left + c.size / 2 + c.spreadX * c.size - 0.5,
  y: 1 - c.bottom - c.size / 2 + c.spreadY * c.size - 0.5,
  size: c.size * c.spreadScale,
  tilt: c.spreadTilt,
});

test("ふだん：表は左下で傾けず、後ろほど右上へずれ、いちばん奥は右上の角にそろう", () => {
  for (const count of [2, 3, 4, 5]) {
    const cards = stackLayout(count, 1, "a");
    assert.equal(cards.length, count);
    assert.equal(cards[0].left, 0);
    assert.equal(cards[0].tilt, 0);
    const last = cards[count - 1];
    assert.ok(Math.abs(last.left + last.size - 1) < 1e-9);
    for (let d = 1; d < count; d += 1) assert.ok(cards[d].left > cards[d - 1].left);
  }
});

test("乗せたとき：種とアルバムが同じなら同じ並び、違えば違う並び（不規則）", () => {
  assert.deepEqual(stackLayout(5, 7, "アルバム"), stackLayout(5, 7, "アルバム"));
  const key = (seed: number, salt: string) => stackLayout(5, seed, salt).map((c) => `${c.spreadX.toFixed(3)},${c.spreadTilt.toFixed(1)}`).join("|");
  assert.notEqual(key(7, "アルバム"), key(8, "アルバム"));
  assert.notEqual(key(7, "アルバム"), key(7, "別のアルバム"));
  // 左右対称にならない（いろいろな種で、左右の傾きの合計が 0 にそろわない）
  const sums = Array.from({ length: 30 }, (_, seed) => stackLayout(5, seed, "x").slice(1).reduce((sum, c) => sum + c.spreadTilt, 0));
  assert.ok(sums.filter((sum) => Math.abs(sum) > 3).length > 15, `${sums.map((s) => s.toFixed(0))}`);
});

test("乗せたとき：表がいちばん大きく、真ん中あたりの手前。ほかは上と左右に散らばる", () => {
  for (let seed = 0; seed < 200; seed += 1) for (const count of [2, 3, 4, 5]) {
    const cards = stackLayout(count, seed, "s").map(spreadOf);
    const front = cards[0];
    assert.ok(Math.abs(front.x) <= 0.05 + 1e-9 && front.y >= 0.04 - 1e-9, `種 ${seed}`);
    for (const card of cards.slice(1)) {
      assert.ok(card.size < front.size, `種 ${seed}：表がいちばん大きい`);
      assert.ok(card.y < front.y + 0.05, `種 ${seed}：表より下には行かない`);
    }
  }
});

test("乗せたとき：どの種でも、タイルからはみ出しすぎない（となりのタイルを大きく隠さない）", () => {
  for (let seed = 0; seed < 300; seed += 1) for (const count of [2, 3, 4, 5]) {
    for (const card of stackLayout(count, seed, "s").map(spreadOf)) {
      assert.ok(Math.abs(card.x) + card.size / 2 <= SPREAD_REACH + 1e-9, `種 ${seed}`);
      assert.ok(Math.abs(card.y) + card.size / 2 <= SPREAD_REACH + 1e-9, `種 ${seed}`);
    }
  }
});
