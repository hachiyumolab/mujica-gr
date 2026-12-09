// ゲームの自己ベスト。端末の localStorage に、遊び方・難易度・（アーティスト検定なら）アーティストごとに 1 つずつ残す。
// ライブラリ（サーバーごと・この端末・デモ）ごとに分ける。途中でやめた回は記録しない（呼ぶ側の決まり）。
import { isBetter, type Difficulty, type Rule, type RunResult } from "./quizCore";

export const RECORDS_KEY = "mujica.game.records";

export type GameRecord = Pick<RunResult, "correct" | "answered" | "planned" | "totalSec" | "cleared"> & { at: number };
export type GameRecords = Record<string, GameRecord>;

/** 記録の置き場所の名前 */
export function recordKey(scope: string, rule: Rule, difficulty: Difficulty, artist: string | null): string {
  return [scope, rule, difficulty, artist ?? ""].join("\u0001");
}

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;

/** 保存してある文字列を読む。壊れた記録は捨てる（読めた分だけ使う） */
export function parseRecords(text: string | null): GameRecords {
  if (!text) return {};
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
    const out: GameRecords = {};
    for (const [key, raw] of Object.entries(value)) {
      const r = raw as Partial<Record<keyof GameRecord, unknown>> | null;
      if (r && isNumber(r.correct) && isNumber(r.answered) && isNumber(r.planned) && isNumber(r.totalSec) && isNumber(r.at) && typeof r.cleared === "boolean") {
        out[key] = { correct: r.correct, answered: r.answered, planned: r.planned, totalSec: r.totalSec, cleared: r.cleared, at: r.at };
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function loadRecords(): GameRecords {
  try {
    return parseRecords(localStorage.getItem(RECORDS_KEY));
  } catch {
    return {};
  }
}

/** 今回の結果が自己ベストなら、保存して true を返す。イントロクイズは、全問に答え終えた回だけが記録になる */
export function saveIfBest(key: string, result: RunResult, now = Date.now()): boolean {
  if (result.rule === "intro" && !result.cleared) return false;
  if (result.answered === 0) return false;
  // 曲当てクイズは、1 問も当てられなかった回は記録にしない（0 問の「ベスト」には意味がない）
  if (result.rule === "guess" && result.correct === 0) return false;
  const records = loadRecords();
  const before = records[key];
  const asResult = (r: GameRecord): RunResult => ({ ...result, ...r, averageSec: 0, understanding: 0, failedAt: null });
  if (before && !isBetter(result.rule, result, asResult(before))) return false;
  records[key] = { correct: result.correct, answered: result.answered, planned: result.planned, totalSec: result.totalSec, cleared: result.cleared, at: now };
  try {
    localStorage.setItem(RECORDS_KEY, JSON.stringify(records));
  } catch {
    return false; // 保存できなければ、記録にならなかったことにする
  }
  return true;
}

// ---- スコアボード：形式・難易度・範囲ごとの、上位 10 件の記録（この端末の中だけ） ----

export const BOARD_KEY = "mujica.game.board";
export const BOARD_SIZE = 10;

/** 上位の記録。置き場所（recordKey）ごとに、よい順に並べて残す */
export type GameBoard = Record<string, GameRecord[]>;

const asRunResult = (rule: Rule, r: GameRecord): RunResult => ({
  rule, difficulty: "easy", ...r, averageSec: 0, understanding: 0, failedAt: null,
});

/** a が b より上位か。イントロクイズは合計時間が短い順、曲当てクイズは正解（到達）数が多い順。同じなら、もう片方の項目で決める */
function ranksAbove(rule: Rule, a: GameRecord, b: GameRecord): boolean {
  if (isBetter(rule, asRunResult(rule, a), asRunResult(rule, b))) return true;
  if (isBetter(rule, asRunResult(rule, b), asRunResult(rule, a))) return false;
  return rule === "intro" && a.correct > b.correct; // 合計時間が同じなら、正解が多いほうが上
}

function parseBoard(text: string | null): GameBoard {
  if (!text) return {};
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
    const out: GameBoard = {};
    for (const [key, list] of Object.entries(value)) {
      if (!Array.isArray(list)) continue;
      // 1 件ずつ、自己ベストと同じ形の検査を通す（壊れた 1 件だけを捨てる）
      const rows = Object.values(parseRecords(JSON.stringify(Object.fromEntries(list.map((row, i) => [String(i), row])))));
      if (rows.length) out[key] = rows.slice(0, BOARD_SIZE);
    }
    return out;
  } catch {
    return {};
  }
}

function loadBoardAll(): GameBoard {
  try {
    return parseBoard(localStorage.getItem(BOARD_KEY));
  } catch {
    return {};
  }
}

/**
 * 置き場所ごとの上位の記録を、よい順に返す。
 * スコアボードを入れる前の自己ベスト（1 件だけ）が残っていて、まだ一覧が無いときは、それを 1 位として見せる
 */
export function loadBoard(key: string): GameRecord[] {
  const list = loadBoardAll()[key];
  if (list?.length) return list;
  const best = loadRecords()[key];
  return best ? [best] : [];
}

/**
 * 今回の結果を一覧に入れて、入った順位（1 から数える）を返す。10 位に入れなかった回・記録にならない回は null。
 * 記録にする条件は、自己ベストと同じ（イントロクイズは全問に答え終えた回だけ、曲当てクイズは 1 問以上当てた回だけ）。
 * 今回の結果を `saveIfBest` で自己ベストに保存する前に呼ぶこと（先に保存すると、今回の記録が旧い自己ベストとして土台に入り、二重になる）
 */
export function addToBoard(key: string, result: RunResult, now = Date.now()): number | null {
  if (result.rule === "intro" && !result.cleared) return null;
  if (result.answered === 0) return null;
  if (result.rule === "guess" && result.correct === 0) return null;
  const entry: GameRecord = { correct: result.correct, answered: result.answered, planned: result.planned, totalSec: result.totalSec, cleared: result.cleared, at: now };
  const all = loadBoardAll();
  const list = loadBoard(key).slice(); // 一覧が無くて旧い自己ベストだけがあるときは、それを土台にする
  // 同じ成績なら、先に出した記録のほうが上（あとから出した記録は、同じ成績の後ろに入れる）
  let index = list.findIndex((row) => ranksAbove(result.rule, entry, row));
  if (index === -1) index = list.length;
  if (index >= BOARD_SIZE) return null;
  list.splice(index, 0, entry);
  all[key] = list.slice(0, BOARD_SIZE);
  try {
    localStorage.setItem(BOARD_KEY, JSON.stringify(all));
  } catch {
    return null; // 保存できなければ、記録にならなかったことにする
  }
  return index + 1;
}
