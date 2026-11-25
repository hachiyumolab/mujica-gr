// 同期の下準備（ハッシュで比べる）のテスト。実行: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { albumKeyOf, planPlaylists, planSync, uploadFolders } from "./syncPlan.ts";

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

test("プレイリストの振り分け：片方だけの名前は、もう一方に作る（相手にある曲だけ入れる）", () => {
  const plan = planPlaylists(
    [{ name: "朝", hashes: ["a", "b", "x"] }],
    [{ name: "夜", hashes: ["b", "c", "y"] }],
    new Set(["a", "b", "x", "c"]), // 端末にあるもの
    new Set(["b", "c", "y", "a"]), // サーバーにあるもの
  );
  assert.deepEqual(plan.toServer, [{ name: "朝", hashes: ["a", "b"], skipped: 1 }]);
  assert.deepEqual(plan.toDevice, [{ name: "夜", hashes: ["b", "c"], skipped: 1 }]);
  assert.deepEqual(plan.sameName, []);
});

test("プレイリストの振り分け：同じ名前は統合せず、sameName に入れる", () => {
  const plan = planPlaylists(
    [{ name: "朝", hashes: ["a"] }],
    [{ name: "朝", hashes: ["b"] }],
    new Set(["a", "b"]),
    new Set(["a", "b"]),
  );
  assert.deepEqual(plan.toServer, []);
  assert.deepEqual(plan.toDevice, []);
  assert.deepEqual(plan.sameName, ["朝"]);
});

test("プレイリストの振り分け：同じ名前が一方で重なれば、最初のものだけ使う", () => {
  const plan = planPlaylists(
    [{ name: "朝", hashes: ["a"] }, { name: "朝", hashes: ["b"] }],
    [],
    new Set(["a", "b"]),
    new Set(),
  );
  assert.deepEqual(plan.toServer, [{ name: "朝", hashes: [], skipped: 1 }]);
});
