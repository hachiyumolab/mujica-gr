// ゲーム（クイズ）の出題と採点の中身。画面や音には触らない純粋な計算だけ（そのままテストできる）。
// 仕様は docs/game-spec.md。
// 形式（流し方）：
//   ・イントロクイズ：曲の始まりを流す
//   ・曲当てクイズ：曲の 15 秒分を流す（開始位置は、最初から終わりまでのどこでも毎回ランダム）
// 遊び方（ミスの扱い）：
//   ・クイズ（すべての曲）：ミス（不正解・時間切れ）は「制限時間＋3秒」を足して、最後まで続ける
//   ・アーティスト検定（選んだアーティストの曲だけ）：ミスで即終了。出題数の 6 割以上の正解で合格

export type Rng = () => number; // 0 以上 1 未満の乱数（テストでは決まった値を返す関数に差し替える）

export type Rule = "intro" | "guess";
/** 遊び方。quiz はミスしても続く。exam（アーティスト検定）はミスで終了 */
export type Mode = "quiz" | "exam";

/** 出題の範囲から決まる遊び方（アーティストを選んでいれば検定） */
export function modeOf(artist: string | null): Mode {
  return artist === null ? "quiz" : "exam";
}
export type Difficulty = "easy" | "normal" | "hard" | "extreme";

/** 出題に使う 1 曲 */
export type QuizTrack = {
  id: string;
  title: string;
  artist: string;
  genre: string;
  durationSec: number;
};

export const DIFFICULTIES: readonly Difficulty[] = ["easy", "normal", "hard", "extreme"];

// 難易度ごとの問題数（Infinity は「全曲」）と、イントロクイズの制限時間（秒）
export const DIFFICULTY_TABLE: Record<Difficulty, { count: number; limitSec: number }> = {
  easy: { count: 10, limitSec: 15 },
  normal: { count: 20, limitSec: 12 },
  hard: { count: 30, limitSec: 10 },
  extreme: { count: Infinity, limitSec: 8 },
};

export const GUESS_CLIP_SECONDS = 15; // 曲当てクイズは、流す 15 秒がそのまま制限時間
export const MISS_PENALTY_SECONDS = 3; // イントロクイズで、ミスに足す秒数
export const CHOICE_COUNT = 4;

/** その遊び方・難易度での制限時間（秒） */
export function limitSecOf(rule: Rule, difficulty: Difficulty): number {
  return rule === "guess" ? GUESS_CLIP_SECONDS : DIFFICULTY_TABLE[difficulty].limitSec;
}

// ---- 曲名のそろえ方 ----

/**
 * 同じ曲に見える題名を、同じ文字列にする。「Song」と「Song (Remastered)」「Song - 2011 Remaster」「Song [Live]」「Song feat. X」を同じにして、
 * 選択肢に並べない・別々の問題にしないために使う。
 */
export function normalizeTitle(title: string): string {
  return title
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[(（[【〔][^)）\]】〕]*[)）\]】〕]/g, " ") // 括弧の中（Remastered・Live・feat. など）
    .replace(/\s[-–—~〜]\s.*$/, " ") // 「 - 2011 Remaster」のような後ろの説明
    .replace(/\b(feat|ft)\.?\s.*$/, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

// ---- 出題できる曲・問題づくり ----

/** 出題できる曲か：題名があり、制限時間より長い */
export function isQuizzable(track: QuizTrack, limitSec: number): boolean {
  return normalizeTitle(track.title) !== "" && track.durationSec >= limitSec;
}

/** 配列を乱数で混ぜる（元は変えない） */
export function shuffle<T>(items: readonly T[], rng: Rng): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** 同じ曲（題名とアーティストが同じに見える）を 1 つにまとめる。ライブ版・リマスター版が別々の問題にならないように */
export function dedupeTracks(tracks: readonly QuizTrack[]): QuizTrack[] {
  const seen = new Set<string>();
  const out: QuizTrack[] = [];
  for (const track of tracks) {
    const key = `${normalizeTitle(track.title)}\u0000${track.artist.normalize("NFKC").toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(track);
  }
  return out;
}

export type Choice = { id: string; label: string };
export type Question = { track: QuizTrack; choices: Choice[]; answerId: string };

/**
 * 1 問の選択肢を作る：正解 1 つ＋まぎらわしい不正解 3 つ。
 * 不正解は、同じアーティストの別の曲 → 同じジャンル → ライブラリ全体の順で選ぶ。正解と同じに見える題名・同士で同じに見える題名は並べない。
 * 4 つ作れなければ null。
 */
export function buildChoices(correct: QuizTrack, scope: readonly QuizTrack[], library: readonly QuizTrack[], rng: Rng): Choice[] | null {
  const taken = new Set([normalizeTitle(correct.title)]);
  const picked: QuizTrack[] = [];
  const take = (candidates: readonly QuizTrack[]) => {
    for (const track of shuffle(candidates, rng)) {
      if (picked.length >= CHOICE_COUNT - 1) return;
      const key = normalizeTitle(track.title);
      if (track.id === correct.id || key === "" || taken.has(key)) continue;
      taken.add(key);
      picked.push(track);
    }
  };
  take(scope.filter((t) => t.artist === correct.artist));
  take(scope.filter((t) => t.genre !== "" && t.genre === correct.genre));
  take(scope);
  take(library.filter((t) => t.genre !== "" && t.genre === correct.genre));
  take(library);
  if (picked.length < CHOICE_COUNT - 1) return null;
  return shuffle([correct, ...picked], rng).map((t) => ({ id: t.id, label: t.title }));
}

export type BuiltQuiz = { questions: Question[] } | { error: "too-few" };

/** 出題できる曲（長さが足り、同じ曲に見えるものをまとめたもの） */
function quizzableTracks(pool: readonly QuizTrack[], rule: Rule, difficulty: Difficulty): QuizTrack[] {
  const limit = limitSecOf(rule, difficulty);
  return dedupeTracks(pool.filter((t) => isQuizzable(t, limit)));
}

/** その範囲・形式・難易度で、実際に出る問題の数 */
export function questionCount(pool: readonly QuizTrack[], rule: Rule, difficulty: Difficulty): number {
  return Math.min(DIFFICULTY_TABLE[difficulty].count, quizzableTracks(pool, rule, difficulty).length);
}

/**
 * 出題する問題を作る。pool は出題の範囲（すべての曲、またはアーティストの曲）、library は選択肢の補いに使うライブラリ全体。
 * 問題数は、難易度の数と、出題できる曲の数の少ないほう（足りなければ、あるだけ）。選択肢が作れない曲は出題しない。
 * 1 問も作れなければ error。
 */
export function buildQuiz(pool: readonly QuizTrack[], library: readonly QuizTrack[], rule: Rule, difficulty: Difficulty, rng: Rng): BuiltQuiz {
  const quizzable = quizzableTracks(pool, rule, difficulty);
  const libraryTracks = dedupeTracks(library);
  const want = DIFFICULTY_TABLE[difficulty].count;
  const questions: Question[] = [];
  for (const track of shuffle(quizzable, rng)) {
    if (questions.length >= want) break;
    const choices = buildChoices(track, pool, libraryTracks, rng);
    if (choices) questions.push({ track, choices, answerId: track.id });
  }
  return questions.length ? { questions } : { error: "too-few" };
}

// ---- 流す位置 ----

/**
 * 曲当てクイズの切り出しの開始位置（秒）。曲の最初から、15 秒がちょうど曲の終わりに収まる位置までの間で、毎回ランダム。
 * 15 秒より短い曲は 0 秒から。
 */
export function pickClipStart(durationSec: number, rng: Rng, clipSec = GUESS_CLIP_SECONDS): number {
  const room = Math.max(0, durationSec - clipSec);
  return rng() * room;
}

/** イントロクイズの開始位置（秒）。始まりの無音が分かっていればそこから（わずかに手前から）、分からなければ 0 秒 */
export function introStart(headSilenceSec: number | null | undefined): number {
  return headSilenceSec && headSilenceSec > 0.05 ? headSilenceSec - 0.05 : 0;
}

// ---- 採点 ----

/** 1 問の答え。timeSec は、問題が始まってから答えるまで（時間切れなら制限時間） */
export type Answer = { trackId: string; chosenId: string | null; correct: boolean; timedOut: boolean; timeSec: number };

/** 答え合わせ：選んだ選択肢と、かかった時間から Answer を作る（chosenId が null なら時間切れ） */
export function judge(question: Question, chosenId: string | null, elapsedSec: number, limitSec: number): Answer {
  const timedOut = chosenId === null;
  return {
    trackId: question.track.id,
    chosenId,
    correct: !timedOut && chosenId === question.answerId,
    timedOut,
    timeSec: timedOut ? limitSec : Math.max(0, Math.min(elapsedSec, limitSec)),
  };
}

/** その答えで、ゲームを終えるか（検定は、ミスの瞬間に終わる） */
export function endsRun(mode: Mode, answer: Answer): boolean {
  return mode === "exam" && !answer.correct;
}

/** 合計時間に数える秒数：正解は答えるまでの時間。クイズのミスは「制限時間＋3 秒」（検定のミスは、そこで終わるので足さない） */
export function chargedSeconds(mode: Mode, answer: Answer, limitSec: number): number {
  if (answer.correct) return answer.timeSec;
  return mode === "quiz" ? limitSec + MISS_PENALTY_SECONDS : answer.timeSec;
}

/**
 * 「正解 / ○」の ○ にする、出題した問題の数。
 * 曲当ては、間違えた時点で終わるので、答えた数（間違えた 1 問を含む）ではなく、出題した数を使う（16 問正解して 17 問目で間違えたら 16 / 20 になる）
 */
export function questionsOf(r: { planned: number; answered: number }): number {
  return Number.isFinite(r.planned) && r.planned > 0 ? Math.max(r.planned, r.answered) : r.answered;
}

export type RunResult = {
  mode: Mode;
  rule: Rule;
  difficulty: Difficulty;
  answered: number; // 答えた問題の数
  correct: number; // 正解の数
  planned: number; // 出題した問題の数
  totalSec: number; // 合計時間（ペナルティを含む）
  averageSec: number; // 正解した問題の平均の速さ（正解が無ければ 0）
  speed: number; // 正解した問題の速さ（1 − 平均時間 ÷ 制限時間。0〜1。正解が無ければ 0）
  understanding: number; // 正答率（正解 ÷ 出題した問題の数。0〜100 の整数）
  cleared: boolean; // 全問に答え終えた（検定は、全問正解）
  failedAt: string | null; // 検定で、ミスした曲の ID
};

/** 答えの並びから、結果をまとめる */
export function summarize(mode: Mode, rule: Rule, difficulty: Difficulty, planned: number, answers: readonly Answer[]): RunResult {
  const limit = limitSecOf(rule, difficulty);
  const correct = answers.filter((a) => a.correct);
  const totalSec = answers.reduce((sum, a) => sum + chargedSeconds(mode, a, limit), 0);
  const miss = answers.find((a) => !a.correct);
  const averageSec = correct.length ? correct.reduce((sum, a) => sum + a.timeSec, 0) / correct.length : 0;
  return {
    mode,
    rule,
    difficulty,
    answered: answers.length,
    correct: correct.length,
    planned,
    totalSec,
    averageSec,
    speed: correct.length ? Math.max(0, 1 - averageSec / limit) : 0,
    understanding: questionsOf({ planned, answered: answers.length }) > 0 ? Math.round((correct.length / questionsOf({ planned, answered: answers.length })) * 100) : 0,
    cleared: answers.length === planned && (mode === "quiz" || !miss),
    failedAt: mode === "exam" && miss ? miss.trackId : null,
  };
}

/** 正解 1 問の得点。正解数が、いちばん大きく効く */
export const POINTS_PER_CORRECT = 1000;
/** 最後まで答え切ったときの上乗せ。「全問正解」が、途中で終わった回より必ず上になる */
const FINISH_BONUS = 300;
/** 速さの得点の上限。同じ正解数のときの差になる程度（正解 1 問の得点より、ずっと小さい） */
const SPEED_BONUS_MAX = 200;
/** 1 問あたりの平均がこの秒数以上なら、速さの得点は 0（制限時間は最長でも 15 秒） */
const SPEED_BONUS_ZERO_SEC = 16;

/** 得点。正解数が最優先で、最後まで答え切る、速く答える、の順に上乗せする。記録の順位は、この得点で決める */
export function scoreOf(r: Pick<RunResult, "correct" | "answered" | "totalSec" | "cleared">): number {
  if (r.correct === 0) return 0;
  const average = r.answered > 0 ? r.totalSec / r.answered : SPEED_BONUS_ZERO_SEC;
  const speed = Math.round(SPEED_BONUS_MAX * Math.max(0, 1 - average / SPEED_BONUS_ZERO_SEC));
  return r.correct * POINTS_PER_CORRECT + (r.cleared ? FINISH_BONUS : 0) + speed;
}

/** いちばん長い連続正解の数（最後の問題まで含める） */
export function maxStreakOf(answers: readonly Pick<Answer, "correct">[]): number {
  let best = 0;
  let run = 0;
  for (const answer of answers) {
    run = answer.correct ? run + 1 : 0;
    best = Math.max(best, run);
  }
  return best;
}

export type Grade = "S" | "A" | "B" | "C" | "D";

/** S ランクに要る点数 */
export const S_RANK_SCORE = 95;

/**
 * 結果のランク。点数（正解の割合＋速さの加点）が 95 以上なら S。
 * それ以外は、出題数に対する正解の割合で、クイズは A（90% 以上）・B（70%）、検定は A（80%）・B（60%）。C（40%）・D は共通
 */
export function gradeOf(r: Pick<RunResult, "mode" | "correct" | "answered" | "planned" | "totalSec" | "cleared"> & { speed?: number }): Grade {
  if (scorePercentOf(r) >= S_RANK_SCORE) return "S";
  const total = questionsOf(r);
  const rate = total > 0 ? r.correct / total : 0;
  const [a, b] = r.mode === "exam" ? [0.8, 0.6] : [0.9, 0.7];
  return rate >= a ? "A" : rate >= b ? "B" : rate >= 0.4 ? "C" : "D";
}

/** 検定の合否。B 以上（6 割以上の正解）で合格。6 割を超えたあとのミスで終わっても、合格 */
export function isPassed(r: Pick<RunResult, "mode" | "correct" | "answered" | "planned" | "totalSec" | "cleared"> & { speed?: number }): boolean {
  const grade = gradeOf(r);
  return grade === "S" || grade === "A" || grade === "B";
}

/** 速さで加わる点数の上限 */
const SPEED_SCORE_MAX = 5;

/**
 * 点数（100 点満点）。全問正解は、どんなに時間がかかっても 100。
 * 全問正解でない回は、正解の割合に、速さの加点を最大 5 点足す（100 点は全問正解だけなので、99.9 で止める）。
 * 速さは正解した問題だけで測る（適当に連打しても増えない）。難易度の制限時間が基準なので、どの難易度でも同じ重みになる。
 * 加点は正解の割合に比例させる（1 問だけ速く当てて終わった回が、大きく加点されないように）。全問正解どうしの順位は、速いほうが上（isBetter）
 */
export function scorePercentOf(r: Pick<RunResult, "correct" | "answered" | "planned"> & { speed?: number }): number {
  if (r.correct === 0) return 0;
  const questions = Math.max(questionsOf(r), 1);
  if (r.correct >= questions) return 100;
  const rate = r.correct / questions;
  const speed = SPEED_SCORE_MAX * rate * (r.speed ?? 0);
  return Math.min(99.9, Math.round((rate * 100 + speed) * 10) / 10); // 小数 1 けた
}

/** 記録として、a が b より良いか。点数が高いほう。同じなら、正解数と速さの得点が多いほう */
export function isBetter(_rule: Rule, a: RunResult, b: RunResult): boolean {
  const pa = scorePercentOf(a);
  const pb = scorePercentOf(b);
  return pa > pb || (pa === pb && scoreOf(a) > scoreOf(b));
}

/** 選択肢の 1 行に収まりにくい、長い曲名か（半角の字は、全角の半分ほどの幅として数える） */
export function isLongTitle(title: string): boolean {
  let width = 0;
  for (const ch of title) width += ch.codePointAt(0)! < 0x2e80 ? 0.55 : 1;
  return width > 28;
}
