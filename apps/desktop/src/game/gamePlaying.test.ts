import { test } from "node:test";
import assert from "node:assert/strict";
import { isGamePlaying } from "./gamePlaying";

test("出題中の印があるときだけ、出題中とみなす", () => {
  assert.equal(isGamePlaying(), false); // 画面が無いところでも落ちない
  const dataset: Record<string, string> = {};
  const globals = globalThis as { document?: unknown };
  globals.document = { documentElement: { dataset } };
  try {
    assert.equal(isGamePlaying(), false);
    dataset.gamePlay = "1";
    assert.equal(isGamePlaying(), true);
  } finally {
    delete globals.document;
  }
});
