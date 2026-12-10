// 検索・絞り込みで一覧を一番上に戻すかの判断のテスト。実行: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { shouldScrollTop } from "./listScroll.ts";

test("一覧の位置：初めて表示したときは動かさない（App が覚えた位置を使う）", () => {
  assert.equal(shouldScrollTop(null, { page: "songs", filter: "" }), false);
});

test("一覧の位置：同じページで検索語・絞り込み・並び順が変わったら、一番上へ戻す", () => {
  assert.equal(shouldScrollTop({ page: "songs", filter: "" }, { page: "songs", filter: "あ" }), true);
  assert.equal(shouldScrollTop({ page: "songs", filter: "あ" }, { page: "songs", filter: "" }), true, "検索を消したときも");
});

test("一覧の位置：条件が同じなら動かさない（ほかの理由で描き直しただけ）", () => {
  assert.equal(shouldScrollTop({ page: "songs", filter: "x" }, { page: "songs", filter: "x" }), false);
});

test("一覧の位置：別のページへ移ったときは動かさない（戻ったときに前の位置から見られるように）", () => {
  // ページを移ると検索語が消えることがあるが、それは「検索した」のではない
  assert.equal(shouldScrollTop({ page: "songs", filter: "x" }, { page: "albums", filter: "" }), false);
});
