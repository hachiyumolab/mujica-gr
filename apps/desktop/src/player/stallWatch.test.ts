// 止まったままの再生を立て直す判断のテスト。実行: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyLoadFailure, recoverDelay, RECOVER_DELAYS_SEC, stallStep, stallWait, STALL_SEC, type StallState } from "./stallWatch.ts";

const sample = (time: number, now: number, extra: Partial<{ key: string; active: boolean; online: boolean }> = {}) =>
  ({ key: "a", time, now, active: true, online: true, ...extra });

// 同じ位置のまま、ms ミリ秒ごとに count 回見回ったときの、読み込み直しの回数
function run(state: StallState | null, from: number, step: number, count: number, time = 0) {
  let reloads = 0;
  let cur = state;
  for (let i = 1; i <= count; i += 1) {
    const r = stallStep(cur, sample(time, from + i * step));
    cur = r.state;
    if (r.reload) reloads += 1;
  }
  return { state: cur, reloads };
}

test("止まり：再生位置が進んでいれば、読み込み直さない", () => {
  let state: StallState | null = null;
  for (let i = 0; i < 60; i += 1) {
    const r = stallStep(state, sample(i * 0.25, i * 1000));
    assert.equal(r.reload, false);
    state = r.state;
  }
});

test("止まり：曲送りのあと 0:00 のまま進まなければ、決めた秒数で読み込み直す", () => {
  const first = stallStep(null, sample(0, 0));
  assert.equal(first.reload, false);
  const before = stallStep(first.state, sample(0, STALL_SEC * 1000 - 1));
  assert.equal(before.reload, false);
  const at = stallStep(before.state, sample(0, STALL_SEC * 1000));
  assert.equal(at.reload, true);
});

test("止まり：途中に動かした位置のまま進まないときも、読み込み直す", () => {
  const start = stallStep(null, sample(10, 0)).state;
  const moved = stallStep(start, sample(95, 1000)).state; // 位置を動かした
  const { reloads } = run(moved, 1000, 1000, STALL_SEC, 95);
  assert.equal(reloads, 1);
});

test("止まり：読み込み直しても進まなければ、待つ時間を延ばす（上限あり）", () => {
  assert.equal(stallWait(0), STALL_SEC * 1000);
  assert.equal(stallWait(1), STALL_SEC * 2000);
  assert.ok(stallWait(10) <= 48_000);
  // 2 分のあいだに読み込み直すのは、6・12・24・48 秒ごとの 4 回まで
  const { reloads } = run(null, 0, 1000, 120);
  assert.equal(reloads, 4);
});

test("止まり：一時停止・曲の終わりなどで鳴らしていないときは、数えない", () => {
  const start = stallStep(null, sample(0, 0)).state;
  const paused = stallStep(start, sample(0, 60_000, { active: false }));
  assert.equal(paused.reload, false);
  assert.equal(paused.state, null);
  // 再開したら、そこから数え直す
  const resumed = stallStep(paused.state, sample(0, 61_000));
  assert.equal(resumed.reload, false);
});

test("止まり：曲が変わったら、前の曲で待った時間を持ち越さない", () => {
  const old = run(null, 0, 1000, STALL_SEC - 1).state;
  const next = stallStep(old, sample(0, STALL_SEC * 1000, { key: "b" }));
  assert.equal(next.reload, false);
  assert.equal(next.state?.key, "b");
  assert.equal(next.state?.tries, 0);
});

test("止まり：通信できないあいだは読み込み直さず、つながってから改めて待つ", () => {
  let state = stallStep(null, sample(0, 0)).state;
  for (let i = 1; i <= 30; i += 1) {
    const r = stallStep(state, sample(0, i * 1000, { online: false }));
    assert.equal(r.reload, false);
    state = r.state;
  }
  const back = stallStep(state, sample(0, 31_000));
  assert.equal(back.reload, false);
  const later = stallStep(back.state, sample(0, 31_000 + STALL_SEC * 1000));
  assert.equal(later.reload, true);
});

test("読み込みの失敗：決めた回数まで、間を空けながら試し直し、そのあとはあきらめる", () => {
  RECOVER_DELAYS_SEC.forEach((sec, i) => assert.equal(recoverDelay(i), sec * 1000));
  assert.equal(recoverDelay(RECOVER_DELAYS_SEC.length), null);
  const total = RECOVER_DELAYS_SEC.reduce((a, b) => a + b, 0);
  assert.ok(total <= 180, "ファイルが本当に無いときも、3 分以内にはあきらめる");
});

test("読み込みの失敗の理由：サーバーが 404・410 と答えたら、ファイルが無い", () => {
  assert.equal(classifyLoadFailure({ status: 404, failed: false }, true), "missing");
  assert.equal(classifyLoadFailure({ status: 410, failed: false }, true), "missing");
});

test("読み込みの失敗の理由：応答が無い・時間切れ・端末がオフラインなら、通信の問題", () => {
  assert.equal(classifyLoadFailure({ failed: true }, true), "network");
  assert.equal(classifyLoadFailure({ status: undefined, failed: false }, true), "network");
  assert.equal(classifyLoadFailure({ status: 404, failed: false }, false), "network", "オフラインのときの応答は信用しない");
});

test("読み込みの失敗の理由：サーバーの一時的な不調（5xx・408・429）は、通信の問題として扱う", () => {
  for (const status of [500, 502, 503, 504, 408, 429]) assert.equal(classifyLoadFailure({ status, failed: false }, true), "network");
});

test("読み込みの失敗の理由：つながっていてファイルもあるのに鳴らないなら、鳴らせない音声", () => {
  assert.equal(classifyLoadFailure({ status: 200, failed: false }, true), "unplayable");
  assert.equal(classifyLoadFailure({ status: 206, failed: false }, true), "unplayable");
});
