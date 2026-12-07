import assert from "node:assert/strict";
import test from "node:test";
import { createUpdater, type FoundUpdate } from "./appUpdate.ts";

const found = (install: FoundUpdate["downloadAndInstall"]): FoundUpdate => ({ version: "9.0.0", downloadAndInstall: install });

test("新しい版が無ければ最新、あれば版を知らせる", async () => {
  assert.deepEqual(await createUpdater(async () => null, async () => {}).check(), { kind: "latest" });
  const updater = createUpdater(async () => found(async () => {}), async () => {});
  assert.deepEqual(await updater.check(), { kind: "available", version: "9.0.0" });
});

test("確認の失敗は、自分で押したときだけ知らせる", async () => {
  const updater = createUpdater(async () => { throw new Error("offline"); }, async () => {});
  assert.deepEqual(await updater.check(true), { kind: "idle" });
  assert.deepEqual(await updater.check(), { kind: "error", message: "Error: offline" });
});

test("重ねて頼んでも、確認は 1 回", async () => {
  let calls = 0;
  const updater = createUpdater(async () => { calls += 1; return null; }, async () => {});
  await Promise.all([updater.check(), updater.check(true)]);
  assert.equal(calls, 1);
});

test("入れ替えは進み具合を出し、終わってから再起動する", async () => {
  const seen: (number | null)[] = [];
  let restarted = false;
  const updater = createUpdater(async () => found(async (onEvent) => {
    onEvent({ event: "Started", data: { contentLength: 200 } });
    onEvent({ event: "Progress", data: { chunkLength: 50 } });
    onEvent({ event: "Progress", data: { chunkLength: 150 } });
    onEvent({ event: "Finished" });
  }), async () => { restarted = true; });
  updater.subscribe(() => {
    const state = updater.get();
    if (state.kind === "installing") seen.push(state.percent);
  });
  await updater.check();
  await updater.install();
  assert.deepEqual(seen, [null, 25, 100]);
  assert.equal(restarted, true);
});

test("入れ替えに失敗したら再起動せず、理由を知らせる", async () => {
  let restarted = false;
  const updater = createUpdater(async () => found(async () => { throw new Error("bad signature"); }), async () => { restarted = true; });
  await updater.check();
  await updater.install();
  assert.deepEqual(updater.get(), { kind: "error", message: "Error: bad signature" });
  assert.equal(restarted, false);
});
