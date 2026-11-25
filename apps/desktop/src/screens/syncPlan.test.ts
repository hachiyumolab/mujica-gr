// 同期の下準備（ハッシュで比べる）のテスト。実行: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { planSync } from "./syncPlan.ts";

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
