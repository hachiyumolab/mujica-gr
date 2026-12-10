// 追加するファイルの選び方を確かめる
import assert from "node:assert/strict";
import test from "node:test";
import { isAddable, MAX_TRACK_BYTES } from "./fileIntake";

test("音声ファイルだけを追加する（隠しファイル・空・大きすぎるものは除く）", () => {
  assert.equal(isAddable({ name: "海.FLAC", size: 10 }), true);
  for (const name of ["cover.jpg", "._海.flac", ".DS_Store", "flac"]) assert.equal(isAddable({ name, size: 10 }), false, name);
  assert.equal(isAddable({ name: "a.mp3", size: 0 }), false);
  assert.equal(isAddable({ name: "a.mp3", size: MAX_TRACK_BYTES + 1 }), false);
});
