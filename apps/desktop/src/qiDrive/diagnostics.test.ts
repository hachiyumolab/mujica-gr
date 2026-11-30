// 診断情報のテキストのテスト。実行: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { diagnosticsText } from "./diagnostics.ts";

test("診断情報：版・環境・接続先・表示の大きさを一行ずつ並べる", () => {
  const text = diagnosticsText({
    version: "0.1.0",
    platform: "MacIntel",
    userAgent: "Mozilla/5.0",
    baseUrl: "http://100.1.2.3:3920",
    zoom: 1.2,
  });
  assert.equal(
    text,
    [
      "Mujic@ GR の診断情報",
      "バージョン：0.1.0",
      "環境：MacIntel",
      "ユーザーエージェント：Mozilla/5.0",
      "接続先：http://100.1.2.3:3920",
      "表示の大きさ：120%",
    ].join("\n"),
  );
});

test("診断情報：分からない項目は、不明や未設定と書く（空の行にしない）", () => {
  const text = diagnosticsText({ version: null, platform: "", userAgent: "", baseUrl: "", zoom: 1 });
  assert.ok(text.includes("バージョン：不明"));
  assert.ok(text.includes("環境：不明"));
  assert.ok(text.includes("接続先：未設定"));
  assert.ok(text.includes("表示の大きさ：100%"));
});
