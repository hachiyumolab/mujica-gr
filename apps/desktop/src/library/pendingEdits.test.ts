import assert from "node:assert/strict";
import test from "node:test";
import { mergeEdit, recordEdit } from "./pendingEdits";

test("合流：サーバーが変わっていなければ、変更後の並びをそのまま使う（順番の変更も通る）", () => {
  assert.deepEqual(mergeEdit({ base: ["a", "b", "c"], desired: ["c", "a", "b"] }, ["a", "b", "c"]), ["c", "a", "b"]);
  assert.deepEqual(mergeEdit({ base: ["a"], desired: ["a", "x", "y"] }, ["a"]), ["a", "x", "y"]);
});

test("合流：サーバーが変わっていたら、足した曲を最後に足し、外した曲を除く（ほかの端末の変更を消さない）", () => {
  // 手元で x を足し、b を外した。そのあいだに、サーバーでは d が足されていた
  const edit = { base: ["a", "b", "c"], desired: ["a", "c", "x"] };
  assert.deepEqual(mergeEdit(edit, ["a", "b", "c", "d"]), ["a", "c", "d", "x"]);
});

test("合流：サーバーが変わっていたら、順番の変更は諦めて、サーバーの並びを残す", () => {
  const edit = { base: ["a", "b", "c"], desired: ["c", "b", "a"] };
  assert.deepEqual(mergeEdit(edit, ["a", "b", "c", "d"]), ["a", "b", "c", "d"]);
});

test("合流：足した曲が、すでにサーバーにあっても、重ならない", () => {
  const edit = { base: ["a"], desired: ["a", "x"] };
  assert.deepEqual(mergeEdit(edit, ["a", "x", "b"]), ["a", "x", "b"]);
});

test("合流：サーバーで外された曲を、手元で外していても、問題なく通る", () => {
  const edit = { base: ["a", "b"], desired: ["a"] };
  assert.deepEqual(mergeEdit(edit, ["a"]), ["a"]);
});

test("記録：最初の base を保ち、いまの並びだけ新しくする", () => {
  let map = recordEdit({}, "p1", ["a", "b"], ["a", "b", "x"]);
  map = recordEdit(map, "p1", ["a", "b"], ["a", "b", "x", "y"]);
  assert.deepEqual(map.p1, { base: ["a", "b"], desired: ["a", "b", "x", "y"] });
});

test("記録：元の並びに戻したら、記録を消す。元の記録は書き換えない", () => {
  const first = recordEdit({}, "p1", ["a"], ["a", "x"]);
  const back = recordEdit(first, "p1", ["a"], ["a"]);
  assert.deepEqual(back, {});
  assert.deepEqual(first.p1, { base: ["a"], desired: ["a", "x"] });
});

test("記録：別のプレイリストは別々に持つ", () => {
  let map = recordEdit({}, "p1", ["a"], ["a", "x"]);
  map = recordEdit(map, "p2", ["b"], ["b", "y"]);
  assert.deepEqual(Object.keys(map).sort(), ["p1", "p2"]);
});
