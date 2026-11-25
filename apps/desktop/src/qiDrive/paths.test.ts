// Qi Drive のパス関数のテスト。実行: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { joinPath, parentPath, breadcrumbs, formatSize, isAudioFile } from "./paths.ts";

test("パスの結合：ルートでは名前だけ、フォルダの中では / でつなぐ", () => {
  assert.equal(joinPath("", "音楽"), "音楽");
  assert.equal(joinPath("音楽", "夏"), "音楽/夏");
});

test("1つ上：深い所は1つ戻り、ルートは空文字のまま", () => {
  assert.equal(parentPath("音楽/夏/海"), "音楽/夏");
  assert.equal(parentPath("音楽"), "");
  assert.equal(parentPath(""), "");
});

test("パンくず：ルートから現在地まで並ぶ", () => {
  assert.deepEqual(breadcrumbs(""), [{ label: "ルート", path: "" }]);
  assert.deepEqual(breadcrumbs("音楽/夏"), [
    { label: "ルート", path: "" },
    { label: "音楽", path: "音楽" },
    { label: "夏", path: "音楽/夏" },
  ]);
});

test("パンくず：前後や連続する / は無視する", () => {
  assert.deepEqual(breadcrumbs("/音楽//夏/"), breadcrumbs("音楽/夏"));
});

test("サイズ表示：単位を付け、不明は —", () => {
  assert.equal(formatSize(null), "—");
  assert.equal(formatSize(-1), "—");
  assert.equal(formatSize(0), "0 B");
  assert.equal(formatSize(1536), "1.5 KB");
  assert.equal(formatSize(5 * 1024 * 1024), "5.0 MB");
});

test("音声ファイルの判定：拡張子で決め、大文字も認める", () => {
  assert.equal(isAudioFile("01 海.flac"), true);
  assert.equal(isAudioFile("Demo.M4A"), true);
  assert.equal(isAudioFile("IMG_0001.jpg"), false);
  assert.equal(isAudioFile("メモ.txt"), false);
});

test("音声ファイルの判定：拡張子が無い・名前が拡張子だけなら音声ではない", () => {
  assert.equal(isAudioFile("README"), false);
  assert.equal(isAudioFile(".flac"), false);
  assert.equal(isAudioFile("フォルダ.flac.bak"), false);
});
