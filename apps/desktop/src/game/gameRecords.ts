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
