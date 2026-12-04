// 着せ替えの選び方と、文字の雨の文字の選び方を確かめる
import { test } from "node:test";
import assert from "node:assert/strict";
import { glyphOf, motifOf } from "./dopagakiBackdrop";

test("スキンの名前から着せ替えを選ぶ。標準や知らない名前は宇宙", () => {
  assert.equal(motifOf("ocean"), "ocean");
  assert.equal(motifOf("forest"), "forest");
  assert.equal(motifOf("latte"), "latte");
  assert.equal(motifOf("terminal"), "terminal");
  assert.equal(motifOf("standard"), "galaxy");
  assert.equal(motifOf(undefined), "galaxy");
  assert.equal(motifOf("unknown"), "galaxy");
});

test("文字の雨の文字は、同じ番号なら同じで、負の数や小数でも 1 文字を返す", () => {
  assert.equal(glyphOf(3), glyphOf(3));
  for (const n of [0, 1, 7.9, -1, -123, 1e6]) assert.equal([...glyphOf(n)].length, 1);
  assert.notEqual(glyphOf(0), glyphOf(1));
});
