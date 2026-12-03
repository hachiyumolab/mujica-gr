import assert from "node:assert/strict";
import test from "node:test";
import { cancelRest, counts, finishItem, headline, itemRatio, newBatch, overallRatio, progressItem, startItem } from "./downloadBatch";

const three = () =>
  newBatch([
    { id: "a", remoteId: "ra", title: "曲A", artist: "歌手" },
    { id: "b", remoteId: "rb", title: "曲B", artist: "歌手" },
    { id: "c", remoteId: "rc", title: "曲C", artist: "歌手" },
  ]);

test("ダウンロード：最初は全部「待機」で、全体は 0", () => {
  const b = three();
  assert.deepEqual(b.items.map((i) => i.state), ["waiting", "waiting", "waiting"]);
  assert.equal(overallRatio(b), 0);
  assert.equal(headline(b), "ダウンロード中　0 / 3 曲");
});

test("ダウンロード：保存中の曲は、届いた割合だけ全体に足す", () => {
  let b = startItem(three(), "a");
  b = progressItem(b, "ra", 50, 100);
  assert.equal(itemRatio(b.items[0]), 0.5);
  assert.equal(overallRatio(b), 0.5 / 3);
  assert.equal(headline(b), "ダウンロード中　1 / 3 曲");
});

test("ダウンロード：終わった曲は 1 曲ぶん。大きさが分からない曲は、割合を出さない", () => {
  let b = finishItem(startItem(three(), "a"), "a", "done");
  b = startItem(b, "b");
  b = progressItem(b, "rb", 999, null);
  assert.equal(itemRatio(b.items[1]), null);
  assert.equal(overallRatio(b), 1 / 3);
});

test("ダウンロード：保存中でない曲への、遅れて届いた知らせは無視する", () => {
  let b = finishItem(startItem(three(), "a"), "a", "done");
  b = progressItem(b, "ra", 10, 100); // 終わった曲
  b = progressItem(b, "rc", 10, 100); // まだ始めていない曲
  assert.equal(b.items[0].received, 0);
  assert.equal(b.items[2].received, 0);
});

test("ダウンロード：中止すると、今の曲は「中止」、始めていない曲も「中止」になる", () => {
  let b = finishItem(startItem(three(), "a"), "a", "done");
  b = finishItem(startItem(b, "b"), "b", "cancelled");
  b = { ...cancelRest(b), finished: true };
  assert.deepEqual(b.items.map((i) => i.state), ["done", "cancelled", "cancelled"]);
  assert.equal(overallRatio(b), 1);
  assert.equal(headline(b), "中止しました（1 曲は保存済み）");
});

test("ダウンロード：中止の待ち中は、見出しで知らせる", () => {
  const b = { ...startItem(three(), "a"), cancelling: true };
  assert.equal(headline(b), "中止しています…");
});

test("ダウンロード：終わったときの見出し（全部成功・一部失敗・1 曲）", () => {
  let ok = three();
  for (const id of ["a", "b", "c"]) ok = finishItem(startItem(ok, id), id, "done");
  assert.equal(headline({ ...ok, finished: true }), "3 曲をこの端末に保存しました");
  const partial = finishItem(ok, "b", "failed", "通信できません");
  assert.equal(headline({ ...partial, finished: true }), "2 曲を保存、1 曲は保存できませんでした");
  assert.deepEqual(counts(partial), { total: 3, done: 2, failed: 1, cancelled: 0, active: 0 });
  const one = finishItem(startItem(newBatch([{ id: "x", remoteId: "rx", title: "X", artist: "" }]), "x"), "x", "done");
  assert.equal(headline({ ...one, finished: true }), "1 曲をこの端末に保存しました");
});
