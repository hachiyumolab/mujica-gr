// 同期の下準備（ハッシュで比べる）のテスト。実行: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { albumKeyOf, planSync, uploadFolders, uploadMark } from "./syncPlan.ts";

test("比べる：端末だけ・サーバーだけ・両方に分ける", () => {
  const plan = planSync(["a", "b", "c"], ["b", "c", "d"]);
  assert.deepEqual(plan.onlyDevice, ["a"]);
  assert.deepEqual(plan.onlyServer, ["d"]);
  assert.deepEqual(plan.shared, ["b", "c"]);
});

test("比べる：同じハッシュが何度あっても一つに数える", () => {
  const plan = planSync(["a", "a", "a"], ["a", "a"]);
  assert.deepEqual(plan.onlyDevice, []);
  assert.deepEqual(plan.onlyServer, []);
  assert.deepEqual(plan.shared, ["a"]);
});

test("比べる：サーバーのハッシュが無い曲（null）は、比べられないので無視する", () => {
  const plan = planSync(["a"], [null, null]);
  assert.deepEqual(plan.onlyDevice, ["a"]);
  assert.deepEqual(plan.onlyServer, []);
});

test("比べる：どちらも空なら、すべて空", () => {
  assert.deepEqual(planSync([], []), { onlyDevice: [], onlyServer: [], shared: [] });
});

test("送り先：アルバムごとに、サーバーのそのアルバムの曲が多いフォルダ", () => {
  const folders = uploadFolders([
    { source_path: "音楽/夏/a.flac", artist: "青い波", album_artist: "青い波", album: "夏" },
    { source_path: "音楽/夏/b.flac", artist: "青い波", album_artist: "青い波", album: "夏" },
    { source_path: "他/c.flac", artist: "灰", album_artist: null, album: "冬" },
  ]);
  assert.equal(folders.get(albumKeyOf("青い波", "青い波", "夏")), "音楽/夏");
  // アルバムアーティストが無ければ、アーティストで同じアルバムにする
  assert.equal(folders.get(albumKeyOf(null, "灰", "冬")), "他");
  assert.equal(folders.get(albumKeyOf("知らない人", null, "夏")), undefined);
});

test("同じアルバムの判定：アーティストが違っても、アルバムアーティストが同じなら同じ", () => {
  assert.equal(albumKeyOf("青い波", "客演", "夏"), albumKeyOf("青い波", "別の客演", "夏"));
  assert.notEqual(albumKeyOf("青い波", null, "夏"), albumKeyOf("青い波", null, "冬"));
});

test("未アップロードの印：サーバーに同じハッシュが無ければ pending、あれば done", () => {
  const server = new Set(["a", "b"]);
  assert.equal(uploadMark("a", server), "done");
  assert.equal(uploadMark("x", server), "pending");
});

test("未アップロードの印：サーバーの一覧が無い・ハッシュが分からないときは印を付けない（null）", () => {
  assert.equal(uploadMark("a", null), null);
  assert.equal(uploadMark(null, new Set(["a"])), null);
});
