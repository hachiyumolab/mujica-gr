// サーバーのバックアップの自動保存で、「今、保存するべきか」の判断と、ファイル名のテスト。実行: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { AUTO_INTERVAL_MS, RETRY_AFTER_FAILURE_MS, isDue, serverBackupName } from "./deviceBackup/serverBackupAuto.ts";

const NOW = Date.UTC(2026, 11, 9, 12, 0, 0);

test("一度も保存していなければ、すぐ保存する", () => {
  assert.equal(isDue({}, NOW), true);
});

test("前回の成功から 1 日たつまでは、保存しない。たったら保存する", () => {
  assert.equal(isDue({ savedAt: NOW - AUTO_INTERVAL_MS + 1 }, NOW), false);
  assert.equal(isDue({ savedAt: NOW - AUTO_INTERVAL_MS }, NOW), true);
});

test("失敗した直後は、少し待ってからやり直す（失敗が続いても、通信を繰り返さない）", () => {
  const failed = { savedAt: NOW - 2 * AUTO_INTERVAL_MS, failedAt: NOW - 1000, error: "x" };
  assert.equal(isDue(failed, NOW), false);
  assert.equal(isDue({ ...failed, failedAt: NOW - RETRY_AFTER_FAILURE_MS }, NOW), true);
});

test("成功から 1 日以内なら、古い失敗の記録があっても保存しない", () => {
  assert.equal(isDue({ savedAt: NOW - 1000, failedAt: NOW - 2000 }, NOW), false);
});

test("保存するファイル名は、日付つきで、Rust 側が受け付ける形", () => {
  const name = serverBackupName(NOW);
  assert.equal(name, "mujica-backup-server-2026-12-09.json");
  assert.match(name, /^mujica-backup-server-[0-9a-zA-Z.-]{1,29}$/);
});
