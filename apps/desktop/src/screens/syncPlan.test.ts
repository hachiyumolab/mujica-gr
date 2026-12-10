// 同期の下準備（ハッシュで比べる）のテスト。実行: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { countUnsentInPlaylists, planPlaylistSync, planPlaylists, planSync, unsentTrackIds, type LocalPl, type RemotePl } from "./syncPlan.ts";

test("未アップロード：サーバーに無い端末の曲だけ印を付ける", () => {
  const unsent = unsentTrackIds(["a", "b", "c"], new Set(["a", "x"]));
  assert.deepEqual([...unsent].sort(), ["b", "c"]);
});

test("未アップロード：サーバーの一覧が読めていないとき（null）は、印を付けない", () => {
  assert.equal(unsentTrackIds(["a"], null).size, 0);
});

test("未アップロード：全部サーバーにあれば、印は無い", () => {
  assert.equal(unsentTrackIds(["a", "b"], new Set(["a", "b"])).size, 0);
});

test("未アップロード（プレイリスト）：サーバーに無い曲を、プレイリストごとに数える", () => {
  const lists = [{ hashes: ["a", "b"] }, { hashes: ["b", "c"] }];
  // 「b」は二つのプレイリストに入っているので二度数える。「a」だけサーバーにある
  assert.equal(countUnsentInPlaylists(lists, new Set(["a"])), 3);
});

test("未アップロード（プレイリスト）：全部サーバーにあれば 0、プレイリストが無ければ 0", () => {
  assert.equal(countUnsentInPlaylists([{ hashes: ["a"] }], new Set(["a"])), 0);
  assert.equal(countUnsentInPlaylists([], new Set()), 0);
});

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

const local = (over: Partial<LocalPl>): LocalPl => ({ id: "L", remoteId: null, name: "朝", updatedAt: "2026-01-01 00:00:00", hashes: [], ...over });
const remote = (over: Partial<RemotePl>): RemotePl => ({ id: "R", name: "朝", updatedAt: "2026-01-01 00:00:00", hashes: [], ...over });
const all = new Set(["a", "b", "c"]);

test("同期：名前を変えても、つながっているものは同じプレイリストとして扱い、作り直さない", () => {
  const actions = planPlaylistSync(
    [local({ id: "L1", remoteId: "R1", name: "夜", updatedAt: "2026-01-05 00:00:00", hashes: ["a"] })],
    [remote({ id: "R1", name: "朝", updatedAt: "2026-01-01 00:00:00", hashes: ["a"] })],
    all,
    all,
  );
  assert.equal(actions.length, 1, "作り直さない（重複しない）");
  assert.equal(actions[0].kind, "pushToServer");
});

test("同期：サーバーで名前を変えたものは、端末の側を更新する（新しいほうを採用）", () => {
  const actions = planPlaylistSync(
    [local({ id: "L1", remoteId: "R1", name: "朝", updatedAt: "2026-01-01 00:00:00", hashes: ["a"] })],
    [remote({ id: "R1", name: "晩", updatedAt: "2026-01-09 00:00:00", hashes: ["a", "b"] })],
    all,
    all,
  );
  assert.equal(actions.length, 1);
  assert.equal(actions[0].kind, "pullToDevice");
  assert.deepEqual(actions[0].hashes, ["a", "b"]);
});

test("同期：初回は名前で対応づける（同じ名前は一つにまとめる）", () => {
  const actions = planPlaylistSync(
    [local({ id: "L1", name: "朝", hashes: ["a"] })],
    [remote({ id: "R1", name: "朝", hashes: ["a"] })],
    all,
    all,
  );
  assert.equal(actions.length, 1, "重複しない");
  assert.equal(actions[0].kind, "pullToDevice", "内容が同じなら、つなぐだけ");
});

test("同期：どちらにも対応しないものは、相手に作る（相手にない曲は入れない）", () => {
  const actions = planPlaylistSync(
    [local({ id: "L1", name: "新", hashes: ["a", "z"] })],
    [remote({ id: "R2", name: "別", hashes: ["b", "y"] })],
    all,
    all,
  );
  assert.deepEqual(
    actions.map((a) => a.kind).sort(),
    ["createOnDevice", "createOnServer"],
  );
  const toServer = actions.find((a) => a.kind === "createOnServer");
  assert.deepEqual(toServer && toServer.hashes, ["a"]);
  assert.equal(toServer && toServer.skipped, 1);
});

test("同期：内容が違えば、更新日時が新しいほうを採用する（同時刻は端末）", () => {
  const newerLocal = planPlaylistSync(
    [local({ id: "L1", remoteId: "R1", updatedAt: "2026-02-01 00:00:00", hashes: ["a"] })],
    [remote({ id: "R1", updatedAt: "2026-01-01 00:00:00", hashes: ["b"] })],
    all,
    all,
  );
  assert.equal(newerLocal[0].kind, "pushToServer");
  const tie = planPlaylistSync(
    [local({ id: "L1", remoteId: "R1", updatedAt: "2026-01-01 00:00:00", hashes: ["a"] })],
    [remote({ id: "R1", updatedAt: "2026-01-01 00:00:00", hashes: ["b"] })],
    all,
    all,
  );
  assert.equal(tie[0].kind, "pushToServer");
});

test("端末に無い曲は、端末の版を送ってもサーバーのプレイリストから消さない", () => {
  const has = { device: new Set(["a", "c"]), server: new Set(["a", "b", "c"]) };
  const remote = { id: "r", name: "夏", updatedAt: "2026-01-01 00:00:00", hashes: ["a", "b", "c"] };
  const local = (hashes: string[], updatedAt = remote.updatedAt) => ({ id: "l", remoteId: "r", name: "夏", updatedAt, hashes });
  // 取り込んだ直後（端末には一部の曲だけ）。もう一度同期しても、受け取るだけにする
  assert.equal(planPlaylistSync([local(["a", "c"])], [remote], has.device, has.server)[0].kind, "pullToDevice");
  // 端末で並べ替えた：送るが、端末に無い b は残す
  const [push] = planPlaylistSync([local(["c", "a"], "2026-02-01 00:00:00")], [remote], has.device, has.server);
  assert.equal(push.kind, "pushToServer");
  assert.deepEqual(push.hashes, ["c", "a", "b"]);
  // 端末にある曲を端末で外した：外れる。無い曲は元の場所の近くに残る
  const [removed] = planPlaylistSync([local(["a"], "2026-02-01 00:00:00")], [remote], has.device, has.server);
  assert.deepEqual(removed.hashes, ["a", "b"]);
});
