// サーバーのバックアップの暗号化まわり（画面側）のテスト。実行: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { encodePassphrase, isEncryptedBackup, passphraseProblem } from "./deviceBackup/serverBackupCrypto.ts";

test("パスフレーズは UTF-8 の base64 にする（日本語・絵文字も、サーバーが元に戻せる）", () => {
  assert.equal(encodePassphrase("abc"), "YWJj");
  for (const text of ["ながいぱすふれーず", "pass 🔑 phrase", "ＡＢＣ１２３４５"]) {
    assert.equal(Buffer.from(encodePassphrase(text), "base64").toString("utf8"), text);
  }
});

test("暗号化されたバックアップだけを見分ける", () => {
  assert.equal(isEncryptedBackup('{"format":"mujica-server-encrypted","version":1}'), true);
  assert.equal(isEncryptedBackup('{"format":"mujica-server","version":1}'), false);
  assert.equal(isEncryptedBackup("not json"), false);
  assert.equal(isEncryptedBackup("null"), false);
  assert.equal(isEncryptedBackup(""), false);
});

test("パスフレーズの検査：8 文字（文字数で数える）以上で、確認と一致すること", () => {
  assert.equal(passphraseProblem("short", "short"), "short");
  assert.equal(passphraseProblem("", ""), "short");
  assert.equal(passphraseProblem("ひらがなのぱすふれ", "ひらがなのぱすふれ"), null);
  assert.equal(passphraseProblem("12345678", "12345679"), "mismatch");
  assert.equal(passphraseProblem("12345678", "12345678"), null);
  // 絵文字などは、1 文字として数える（サーバーも文字数で数える）
  assert.equal(passphraseProblem("🔑🔑🔑🔑🔑🔑🔑", "🔑🔑🔑🔑🔑🔑🔑"), "short");
});
