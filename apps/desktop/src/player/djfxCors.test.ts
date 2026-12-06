import { test } from "node:test";
import assert from "node:assert/strict";
import { RETRY_MS, createServerProbe } from "./djfxCors";

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

test("はじめは確かめ中（null）。確かめ終わったら、その答えを返す", async () => {
  const probe = createServerProbe(async () => true);
  assert.equal(probe.status("http://s"), null);
  await tick();
  assert.equal(probe.status("http://s"), true);
});

test("確かめは同時に 1 回だけ。「読める」は、何度聞いても確かめ直さない", async () => {
  let calls = 0;
  const probe = createServerProbe(async () => { calls += 1; return true; });
  probe.status("http://s");
  probe.status("http://s");
  await tick();
  probe.status("http://s");
  probe.status("http://s");
  await tick();
  assert.equal(calls, 1);
});

test("「読めない」は、時間がたったら自動で確かめ直す。確かめ直しているあいだも、答えは「読めない」のまま（確認中の null にならない）", async () => {
  let clock = 0;
  let allowed = false;
  let calls = 0;
  const probe = createServerProbe(async () => { calls += 1; return allowed; }, () => clock);
  probe.status("http://s");
  await tick();
  assert.equal(probe.status("http://s"), false);
  assert.equal(calls, 1);
  clock = RETRY_MS - 1; // まだ早い
  assert.equal(probe.status("http://s"), false);
  assert.equal(calls, 1);
  clock = RETRY_MS; // サーバーを更新して、許可が入った
  allowed = true;
  assert.equal(probe.status("http://s"), false); // 確かめ直しを始めるが、答えはまだ今までのまま
  assert.equal(calls, 2);
  await tick();
  assert.equal(probe.status("http://s"), true); // アプリを開き直さなくても、使えるようになる
});

test("確かめに失敗（通信できない）したときも「読めない」にして、あとで確かめ直す", async () => {
  let clock = 0;
  let fail = true;
  const probe = createServerProbe(async () => { if (fail) throw new Error("offline"); return true; }, () => clock);
  probe.status("http://s");
  await tick();
  assert.equal(probe.status("http://s"), false);
  fail = false;
  clock = RETRY_MS;
  probe.status("http://s");
  await tick();
  assert.equal(probe.status("http://s"), true);
});

test("サーバーごとに別々に覚える", async () => {
  const probe = createServerProbe(async (server) => server === "http://a");
  probe.status("http://a");
  probe.status("http://b");
  await tick();
  assert.equal(probe.status("http://a"), true);
  assert.equal(probe.status("http://b"), false);
});
