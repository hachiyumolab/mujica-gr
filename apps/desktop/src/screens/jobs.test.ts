// 取り込みジョブの表示と操作の判定のテスト。実行: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { canCancel, canResume, canRetryFailures, isActive, progressText, statusLabel } from "./jobs.ts";

test("取り込み：停止できるのは待機中と取り込み中だけ", () => {
  assert.equal(canCancel("queued"), true);
  assert.equal(canCancel("running"), true);
  assert.equal(canCancel("cancelling"), false);
  assert.equal(canCancel("completed"), false);
});

test("取り込み：再開できるのは停止・中断・失敗のとき", () => {
  assert.equal(canResume("cancelled"), true);
  assert.equal(canResume("interrupted"), true);
  assert.equal(canResume("failed"), true);
  assert.equal(canResume("running"), false);
  assert.equal(canResume("completed"), false);
});

test("取り込み：失敗分の再試行は、作業中でなく失敗があるときだけ", () => {
  assert.equal(canRetryFailures({ status: "completed", failed: 2 }), true);
  assert.equal(canRetryFailures({ status: "completed", failed: 0 }), false);
  assert.equal(canRetryFailures({ status: "running", failed: 2 }), false);
});

test("取り込み：作業中の判定と、表示の文", () => {
  assert.equal(isActive("cancelling"), true);
  assert.equal(isActive("interrupted"), false);
  assert.equal(statusLabel("completed"), "完了");
  assert.equal(
    progressText({ processed: 120, total: 300, imported: 118, failed: 2 }),
    "120 / 300 件（成功 118・失敗 2）",
  );
});
