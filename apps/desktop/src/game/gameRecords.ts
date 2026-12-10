// ゲームの自己ベスト。端末の localStorage に、遊び方・難易度・（アーティスト検定なら）アーティストごとに 1 つずつ残す。
// ライブラリ（サーバーごと・この端末・デモ）ごとに分ける。途中でやめた回は記録しない（呼ぶ側の決まり）。
import { isBetter, type Difficulty, type Rule, type RunResult } from "./quizCore";
import type { ServerGameRecord } from "../qiDrive/client";

export const RECORDS_KEY = "mujica.game.records";

// speed は、速さの加点に使う値。この項目が無い前の記録は、加点なしになる
export type GameRecord = Pick<RunResult, "correct" | "answered" | "planned" | "totalSec" | "cleared"> & { at: number; speed?: number };
export type GameRecords = Record<string, GameRecord>;

/** 記録の置き場所の名前 */
export function recordKey(scope: string, rule: Rule, difficulty: Difficulty, artist: string | null): string {
  const key = [scope, rule, difficulty, artist ?? ""].join("\u0001");
  // ミスの扱いを変えた組み合わせ（クイズの曲当て・検定のイントロ）は、前の記録と条件が違うので、別の置き場所にする（前の記録は消さない）
  const changed = artist === null ? rule === "guess" : rule === "intro";
  return changed ? `${key}\u00012` : key;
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
        out[key] = { correct: r.correct, answered: r.answered, planned: r.planned, totalSec: r.totalSec, cleared: r.cleared, at: r.at, ...(isNumber(r.speed) ? { speed: r.speed } : {}) };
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
  if (result.mode === "quiz" && !result.cleared) return false;
  if (result.answered === 0) return false;
  // 1 問も当てられなかった回は、記録にしない（0 問の「ベスト」には意味がない。イントロクイズは時間だけで順位が決まるため、全問はずしても早く終われば 1 位になってしまう）
  if (result.correct === 0) return false;
  const records = loadRecords();
  const before = records[key];
  const asResult = (r: GameRecord): RunResult => ({ ...result, ...r, speed: r.speed ?? 0, averageSec: 0, understanding: 0, failedAt: null });
  if (before && !isBetter(result.rule, result, asResult(before))) return false;
  records[key] = { correct: result.correct, answered: result.answered, planned: result.planned, totalSec: result.totalSec, cleared: result.cleared, speed: result.speed, at: now };
  try {
    localStorage.setItem(RECORDS_KEY, JSON.stringify(records));
  } catch {
    return false; // 保存できなければ、記録にならなかったことにする
  }
  return true;
}

// ---- スコアボード：形式・難易度・範囲ごとの、上位 10 件の記録 ----

export const BOARD_KEY = "mujica.game.board";
export const BOARD_SIZE = 10;

/** 上位の記録。置き場所（recordKey）ごとに、よい順に並べて残す */
export type GameBoard = Record<string, GameRecord[]>;

const asRunResult = (rule: Rule, r: GameRecord): RunResult => ({
  mode: "quiz", rule, difficulty: "easy", ...r, speed: r.speed ?? 0, averageSec: 0, understanding: 0, failedAt: null,
});

/** a が b より上位か。得点が高いほう。同じ得点なら、正解が多いほう */
function ranksAbove(rule: Rule, a: GameRecord, b: GameRecord): boolean {
  if (isBetter(rule, asRunResult(rule, a), asRunResult(rule, b))) return true;
  if (isBetter(rule, asRunResult(rule, b), asRunResult(rule, a))) return false;
  return a.correct > b.correct;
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
 * 記録にする条件は、自己ベストと同じ（クイズは全問に答え終えた回だけ。どちらも 1 問以上当てた回だけ）。
 * 今回の結果を `saveIfBest` で自己ベストに保存する前に呼ぶこと（先に保存すると、今回の記録が旧い自己ベストとして土台に入り、二重になる）
 */
export function addToBoard(key: string, result: RunResult, now = Date.now()): number | null {
  if (result.mode === "quiz" && !result.cleared) return null;
  if (result.answered === 0) return null;
  if (result.correct === 0) return null;
  const entry: GameRecord = { correct: result.correct, answered: result.answered, planned: result.planned, totalSec: result.totalSec, cleared: result.cleared, speed: result.speed, at: now };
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

// ---- 端末の間の同期（サーバーがあるとき） ----
// サーバーには、ライブラリの名前（接続先）を除いた置き場所で渡す。同じサーバーでも、端末によって接続先の書き方が違うため。

const SEPARATOR = "\u0001";

/** このライブラリの記録を、サーバーに送る形にする（一覧と自己ベストの両方。同じ記録は 1 つにする） */
export function recordsToSend(scope: string): ServerGameRecord[] {
  const prefix = `${scope}${SEPARATOR}`;
  const out = new Map<string, ServerGameRecord>();
  const board = loadBoardAll();
  const best = loadRecords();
  for (const key of new Set([...Object.keys(board), ...Object.keys(best)])) {
    if (!key.startsWith(prefix)) continue;
    for (const r of [...(board[key] ?? []), ...(best[key] ? [best[key]] : [])]) {
      const name = key.slice(prefix.length);
      out.set(`${name}${SEPARATOR}${r.at}`, {
        board: name, at: r.at, correct: r.correct, answered: r.answered, planned: r.planned, total_sec: r.totalSec, cleared: r.cleared,
        ...(r.speed === undefined ? {} : { speed: r.speed }),
      });
    }
  }
  return [...out.values()];
}

/** 置き場所の名前から、順位の決め方（遊び方）を読む */
const ruleOf = (key: string) => key.split(SEPARATOR)[1] as Rule;

/** サーバーの記録を、このライブラリの記録に足す（上位 10 件と自己ベストを作り直す）。変わったら true */
export function mergeRecords(scope: string, incoming: ServerGameRecord[]): boolean {
  const added = new Map<string, GameRecord[]>();
  for (const r of incoming) {
    const key = `${scope}${SEPARATOR}${r.board}`;
    const record: GameRecord = {
      correct: r.correct, answered: r.answered, planned: r.planned, totalSec: r.total_sec, cleared: r.cleared, at: r.at,
      ...(r.speed === undefined || r.speed === null ? {} : { speed: r.speed }),
    };
    added.set(key, [...(added.get(key) ?? []), record]);
  }
  const board = loadBoardAll();
  const best = loadRecords();
  const before = JSON.stringify([board, best]);
  for (const [key, records] of added) {
    const byTime = new Map<number, GameRecord>();
    for (const r of [...records, ...loadBoard(key)]) byTime.set(r.at, r);
    const rule = ruleOf(key);
    // 同じ成績なら、先に出した記録が上（addToBoard と同じ）
    const list = [...byTime.values()]
      .sort((a, b) => (ranksAbove(rule, a, b) ? -1 : ranksAbove(rule, b, a) ? 1 : a.at - b.at))
      .slice(0, BOARD_SIZE);
    board[key] = list;
    best[key] = list[0];
  }
  if (JSON.stringify([board, best]) === before) return false;
  try {
    localStorage.setItem(BOARD_KEY, JSON.stringify(board));
    localStorage.setItem(RECORDS_KEY, JSON.stringify(best));
  } catch {
    return false;
  }
  return true;
}
