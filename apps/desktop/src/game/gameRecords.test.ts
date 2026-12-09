// ゲームの自己ベストの保存を確かめる
import assert from "node:assert/strict";
import test from "node:test";
import { loadRecords, parseRecords, recordKey, saveIfBest, RECORDS_KEY } from "./gameRecords";
import type { RunResult } from "./quizCore";

// テスト用の、メモリの中だけの localStorage（Node には無い）
const store = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, String(value)),
    removeItem: (key: string) => void store.delete(key),
  },
});

const result = (over: Partial<RunResult>): RunResult => ({
  rule: "intro", difficulty: "easy", answered: 10, correct: 8, planned: 10, totalSec: 60, averageSec: 5, understanding: 80, cleared: true, failedAt: null, ...over,
});

test("読み込み：壊れた保存や、形の違う記録は捨てる", () => {
  assert.deepEqual(parseRecords(null), {});
  assert.deepEqual(parseRecords("壊れている"), {});
  assert.deepEqual(parseRecords("[1,2]"), {});
  const good = { correct: 3, answered: 4, planned: 10, totalSec: 12.5, cleared: false, at: 1 };
  assert.deepEqual(parseRecords(JSON.stringify({ ok: good, bad: { correct: "x" }, worse: null })), { ok: good });
});

test("記録の置き場所は、ライブラリ・遊び方・難易度・アーティストで分かれる", () => {
  assert.notEqual(recordKey("s", "intro", "easy", null), recordKey("s", "intro", "easy", "A"));
  assert.notEqual(recordKey("s", "intro", "easy", null), recordKey("s", "guess", "easy", null));
  assert.notEqual(recordKey("s", "intro", "easy", null), recordKey("d", "intro", "easy", null));
});

test("イントロクイズ：合計時間が短くなったときだけ記録を更新する", () => {
  const key = recordKey("test-intro", "intro", "easy", null);
  assert.equal(saveIfBest(key, result({ totalSec: 60 }), 1), true);
  assert.equal(saveIfBest(key, result({ totalSec: 70 }), 2), false);
  assert.equal(loadRecords()[key].totalSec, 60);
  assert.equal(saveIfBest(key, result({ totalSec: 50 }), 3), true);
  assert.equal(loadRecords()[key].at, 3);
});

test("イントロクイズ：最後まで答えていない回は記録しない。答えが 0 件も記録しない", () => {
  const key = recordKey("test-incomplete", "intro", "easy", null);
  assert.equal(saveIfBest(key, result({ cleared: false, answered: 4 }), 1), false);
  assert.equal(saveIfBest(key, result({ answered: 0, cleared: false }), 1), false);
  assert.equal(loadRecords()[key], undefined);
});

test("曲当てクイズ：到達した数が多いほど良く、ミスで終わった回も記録になる", () => {
  const key = recordKey("test-guess", "guess", "hard", "A");
  const guess = (correct: number, totalSec: number) => result({ rule: "guess", difficulty: "hard", answered: correct + 1, correct, planned: 30, totalSec, cleared: false });
  assert.equal(saveIfBest(key, guess(5, 40), 1), true);
  assert.equal(saveIfBest(key, guess(4, 10), 2), false);
  assert.equal(saveIfBest(key, guess(5, 30), 3), true);
  assert.equal(saveIfBest(key, guess(7, 90), 4), true);
  assert.equal(loadRecords()[key].correct, 7);
  assert.ok(localStorage.getItem(RECORDS_KEY));
});

test("曲当てクイズ：1 問も当てられなかった回は、記録にしない", () => {
  const key = recordKey("test-guess-zero", "guess", "easy", null);
  assert.equal(saveIfBest(key, result({ rule: "guess", answered: 1, correct: 0, cleared: false }), 1), false);
  assert.equal(loadRecords()[key], undefined);
});
