// 取り込みジョブの表示と操作の判定のテスト。実行: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  canCancel,
  canResume,
  canRetryFailures,
  formatJobTime,
  isActive,
  jobTarget,
  progressRatio,
  progressText,
  statusLabel,
} from "./jobs.ts";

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

test("取り込み：進み具合の割合は 0〜1、完了は 1、件数が未定なら 0", () => {
  assert.equal(progressRatio({ status: "running", processed: 30, total: 120 }), 0.25);
  assert.equal(progressRatio({ status: "completed", processed: 0, total: 0 }), 1);
  assert.equal(progressRatio({ status: "queued", processed: 0, total: 0 }), 0);
  assert.equal(progressRatio({ status: "running", processed: 130, total: 120 }), 1);
});

test("取り込み：対象が空（保存ルート）なら「Qi Drive 全体」", () => {
  assert.equal(jobTarget(""), "Qi Drive 全体");
  assert.equal(jobTarget("音楽/夏"), "音楽/夏");
});

test("取り込み：開始時刻は「月/日 時:分」、今年でなければ年も付け、読めなければ空", () => {
  const now = new Date(2026, 10, 25, 15, 0);
  assert.equal(formatJobTime(new Date(2026, 10, 25, 9, 5).toISOString(), now), "11/25 09:05");
  assert.equal(formatJobTime(new Date(2025, 0, 3, 23, 59).toISOString(), now), "2025/1/3 23:59");
  assert.equal(formatJobTime("まちがい", now), "");
});
