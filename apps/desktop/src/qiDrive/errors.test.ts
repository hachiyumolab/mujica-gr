// Mujica API のエラー文の見分け方のテスト。実行: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { isConnectionError } from "./errors.ts";

test("つながらないエラー：Rust 側の「接続できません」の文を見分ける", () => {
  assert.equal(isConnectionError("Mujica API に接続できません: error sending request for url (http://100.85.48.21:3920/api/v1/health)"), true);
  assert.equal(isConnectionError("Error: Mujica API に接続できません: timed out"), true);
});

test("つながらないエラー：応答が返ってきた失敗や、URL の誤りは含めない", () => {
  assert.equal(isConnectionError("Mujica API の応答が失敗しました（HTTP 404）"), false);
  assert.equal(isConnectionError("接続先の URL が正しくありません: relative URL without a base"), false);
});
