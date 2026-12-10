// ゲームの自己ベストの保存を確かめる
import assert from "node:assert/strict";
import test from "node:test";
import { addToBoard, BOARD_KEY, BOARD_SIZE, loadBoard, loadRecords, mergeRecords, parseRecords, recordKey, recordsToSend, saveIfBest, RECORDS_KEY } from "./gameRecords";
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
  mode: "quiz", rule: "intro", difficulty: "easy", answered: 10, correct: 8, planned: 10, totalSec: 60, averageSec: 5, speed: 0.5, understanding: 80, cleared: true, failedAt: null, ...over,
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
  const guess = (correct: number, totalSec: number) => result({ mode: "exam", rule: "guess", difficulty: "hard", answered: correct + 1, correct, planned: 30, totalSec, cleared: false });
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

test("スコアボード：イントロクイズは、合計時間が短い順に並び、10 件まで残る", () => {
  const key = recordKey("board-intro", "intro", "easy", null);
  assert.equal(addToBoard(key, result({ totalSec: 60 }), 1), 1);
  assert.equal(addToBoard(key, result({ totalSec: 50 }), 2), 1);
  assert.equal(addToBoard(key, result({ totalSec: 55 }), 3), 2);
  assert.deepEqual(loadBoard(key).map((row) => row.totalSec), [50, 55, 60]);
  for (let i = 0; i < 12; i += 1) addToBoard(key, result({ totalSec: 40 + i }), 10 + i);
  const board = loadBoard(key);
  assert.equal(board.length, BOARD_SIZE);
  assert.equal(board[0].totalSec, 40);
  assert.equal(addToBoard(key, result({ totalSec: 999 }), 99), null); // 10 位に入れなかった回は、入らない
  assert.equal(loadBoard(key).length, BOARD_SIZE);
});

test("スコアボード：合計時間が同じなら、正解が多い順。同じ成績なら、先に出した記録が上", () => {
  const key = recordKey("board-tie", "intro", "easy", null);
  addToBoard(key, result({ totalSec: 60, correct: 5 }), 1);
  assert.equal(addToBoard(key, result({ totalSec: 60, correct: 8 }), 2), 1);
  assert.equal(addToBoard(key, result({ totalSec: 60, correct: 8 }), 3), 2);
  assert.deepEqual(loadBoard(key).map((row) => row.at), [2, 3, 1]);
});

test("スコアボード：検定は、到達数が多い順（同じなら合計時間が短い順）。1 問も当てなければ入らない", () => {
  const key = recordKey("board-guess", "guess", "easy", "A");
  const guess = (over: Partial<RunResult>) => result({ mode: "exam", rule: "guess", cleared: false, ...over });
  assert.equal(addToBoard(key, guess({ correct: 3, totalSec: 30 }), 1), 1);
  assert.equal(addToBoard(key, guess({ correct: 5, totalSec: 90 }), 2), 1);
  assert.equal(addToBoard(key, guess({ correct: 5, totalSec: 60 }), 3), 1);
  assert.deepEqual(loadBoard(key).map((row) => row.at), [3, 2, 1]);
  assert.equal(addToBoard(key, guess({ correct: 0 }), 4), null);
});

test("スコアボード：全問に答え終えていないイントロクイズは入らない", () => {
  const key = recordKey("board-incomplete", "intro", "easy", null);
  assert.equal(addToBoard(key, result({ cleared: false }), 1), null);
  assert.deepEqual(loadBoard(key), []);
});

test("スコアボード：一覧が無いときは、旧い自己ベストを 1 位として見せ、それを土台に順位をつける", () => {
  const key = recordKey("board-legacy", "intro", "easy", null);
  saveIfBest(key, result({ totalSec: 60 }), 1);
  assert.deepEqual(loadBoard(key).map((row) => row.totalSec), [60]);
  assert.equal(addToBoard(key, result({ totalSec: 70 }), 2), 2);
  assert.deepEqual(loadBoard(key).map((row) => row.totalSec), [60, 70]);
});

test("スコアボード：壊れた保存は捨て、読めた分だけ使う", () => {
  const key = recordKey("board-broken", "intro", "easy", null);
  const good = { correct: 3, answered: 4, planned: 10, totalSec: 12.5, cleared: true, at: 1 };
  store.set(BOARD_KEY, JSON.stringify({ [key]: [good, { correct: "x" }, null] }));
  assert.deepEqual(loadBoard(key), [good]);
  store.set(BOARD_KEY, "壊れている");
  assert.deepEqual(loadBoard(key), []);
});

test("1 問も当てていないイントロクイズは、自己ベストにもスコアボードにも入らない", () => {
  const key = recordKey("zero-intro", "intro", "easy", null);
  assert.equal(saveIfBest(key, result({ correct: 0, totalSec: 10 }), 1), false);
  assert.equal(addToBoard(key, result({ correct: 0, totalSec: 10 }), 1), null);
  assert.deepEqual(loadBoard(key), []);
});

test("同期：ライブラリの名前を除いて送り、別の端末の記録は順位どおりに混ざる", () => {
  const key = recordKey("server:http://a", "intro", "easy", null);
  addToBoard(key, result({ totalSec: 60 }), 100);
  saveIfBest(key, result({ totalSec: 60 }), 100);
  const sent = recordsToSend("server:http://a");
  assert.equal(sent.length, 1); // 一覧と自己ベストの同じ記録は 1 つ
  assert.ok(!sent[0].board.includes("server:"));

  const other = { ...sent[0], at: 200, total_sec: 50 };
  assert.equal(mergeRecords("server:http://a", [...sent, other]), true);
  assert.deepEqual(loadBoard(key).map((r) => r.at), [200, 100]);
  assert.equal(loadRecords()[key].at, 200);
  // もう一度合わせても、増えない・変わらない
  assert.equal(mergeRecords("server:http://a", [...sent, other]), false);
  // ほかのライブラリの記録は送らない
  assert.deepEqual(recordsToSend("server:http://b"), []);
});

test("同期：一覧は上位 10 件まで", () => {
  const board = recordKey("x", "guess", "hard", "A").slice(2);
  const many = Array.from({ length: BOARD_SIZE + 3 }, (_, i) => ({ board, at: i, correct: i + 1, answered: i + 2, planned: 30, total_sec: 10, cleared: false }));
  mergeRecords("server:many", many);
  const list = loadBoard(`server:many\u0001${board}`);
  assert.equal(list.length, BOARD_SIZE);
  assert.equal(list[0].correct, BOARD_SIZE + 3);
});
