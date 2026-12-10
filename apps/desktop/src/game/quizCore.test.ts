// ゲームの出題・採点の中身を確かめる
import assert from "node:assert/strict";
import test from "node:test";
import {
  buildChoices, buildQuiz, chargedSeconds, dedupeTracks, endsRun, gradeOf, introStart, isBetter, maxStreakOf, scorePercentOf, isQuizzable, judge, limitSecOf, scoreOf,
  isLongTitle, normalizeTitle, pickClipStart, questionsOf, summarize, type Answer, type Question, type QuizTrack, type Rng,
} from "./quizCore";

// 決まった順に値を返す乱数（テストを毎回同じにする）
function seeded(seed = 7): Rng {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}
const song = (id: string, title: string, artist = "A", genre = "Pop", durationSec = 200): QuizTrack => ({ id, title, artist, genre, durationSec });
const library = (n: number, artist = "A"): QuizTrack[] => Array.from({ length: n }, (_, i) => song(`t${i}`, `曲 ${i}`, i % 2 ? artist : "B"));

test("曲名のそろえ方：リマスター・ライブ・feat. などの付き方の違いを同じにする", () => {
  assert.equal(normalizeTitle("Song"), normalizeTitle("Song (Remastered 2011)"));
  assert.equal(normalizeTitle("Song"), normalizeTitle("Song - 2011 Remaster"));
  assert.equal(normalizeTitle("Song"), normalizeTitle("SONG [Live]"));
  assert.equal(normalizeTitle("Song"), normalizeTitle("Song feat. Someone"));
  assert.equal(normalizeTitle("夜に駆ける"), normalizeTitle("夜に駆ける（Live）"));
  assert.notEqual(normalizeTitle("Song"), normalizeTitle("Other Song"));
  assert.equal(normalizeTitle("  !!! "), "");
});

test("出題できる曲：題名があり、制限時間より長い", () => {
  assert.equal(isQuizzable(song("a", "x", "A", "", 20), 15), true);
  assert.equal(isQuizzable(song("a", "x", "A", "", 10), 15), false);
  assert.equal(isQuizzable(song("a", "（）", "A", "", 200), 15), false);
});

test("同じ曲に見えるもの（リマスター版など）は 1 つにまとめる", () => {
  const out = dedupeTracks([song("1", "Song"), song("2", "Song (Remastered)"), song("3", "Song", "B"), song("4", "Another")]);
  assert.deepEqual(out.map((t) => t.id), ["1", "3", "4"]);
});

test("選択肢：4 つで、正解が 1 つだけ入り、同じに見える題名は並ばない", () => {
  const lib = [song("c", "Correct"), song("x1", "Correct (Live)"), song("d1", "D1"), song("d2", "D2"), song("d3", "D3"), song("d4", "D4")];
  for (let seed = 1; seed < 40; seed += 1) {
    const choices = buildChoices(lib[0], lib, lib, seeded(seed))!;
    assert.equal(choices.length, 4);
    assert.equal(choices.filter((c) => c.id === "c").length, 1);
    assert.equal(new Set(choices.map((c) => normalizeTitle(c.label))).size, 4);
    assert.ok(!choices.some((c) => c.id === "x1"), "正解と同じに見える題名は不正解に使わない");
  }
});

test("選択肢：同じアーティストの別の曲を優先し、足りなければ同じジャンル・全体から補う", () => {
  const scope = [song("c", "C", "X"), song("s1", "S1", "X"), song("s2", "S2", "X"), song("s3", "S3", "X"), song("o1", "O1", "Y")];
  const choices = buildChoices(scope[0], scope, scope, seeded())!;
  assert.deepEqual(choices.map((c) => c.id).sort(), ["c", "s1", "s2", "s3"]);
  const few = [song("c", "C", "X"), song("s1", "S1", "X")];
  const filled = buildChoices(few[0], few, [...few, song("g1", "G1", "Z"), song("g2", "G2", "Z")], seeded())!;
  assert.equal(filled.length, 4);
});

test("選択肢：4 つ作れなければ null", () => {
  const few = [song("a", "A"), song("b", "B"), song("c", "C")];
  assert.equal(buildChoices(few[0], few, few, seeded()), null);
});

test("出題：難易度の問題数まで。曲が足りなければ、あるだけ。同じ曲は 1 度しか出ない", () => {
  const lib = library(40);
  const easy = buildQuiz(lib, lib, "intro", "easy", seeded());
  assert.ok("questions" in easy);
  assert.equal(easy.questions.length, 10);
  assert.equal(new Set(easy.questions.map((q) => q.track.id)).size, 10);
  const small = library(6);
  const few = buildQuiz(small, small, "intro", "easy", seeded());
  assert.ok("questions" in few);
  assert.ok(few.questions.length <= 6 && few.questions.length >= 1);
  const extreme = buildQuiz(lib, lib, "intro", "extreme", seeded());
  assert.ok("questions" in extreme);
  assert.equal(extreme.questions.length, 40);
});

test("出題：曲が少なすぎて選択肢が作れなければ、始められない", () => {
  const lib = library(3);
  assert.deepEqual(buildQuiz(lib, lib, "intro", "easy", seeded()), { error: "too-few" });
  assert.deepEqual(buildQuiz([], [], "guess", "easy", seeded()), { error: "too-few" });
});

test("出題：制限時間より短い曲は出ない（曲当ては 15 秒）", () => {
  const lib = [...library(10).map((t, i) => (i < 4 ? { ...t, durationSec: 12 } : t))];
  const quiz = buildQuiz(lib, lib, "guess", "easy", seeded());
  assert.ok("questions" in quiz);
  assert.ok(quiz.questions.every((q) => q.track.durationSec >= 15));
});

test("アーティスト検定：範囲のアーティストの曲だけが問題になり、選択肢は補われる", () => {
  const lib = library(30);
  const pool = lib.filter((t) => t.artist === "A");
  const quiz = buildQuiz(pool, lib, "intro", "easy", seeded());
  assert.ok("questions" in quiz);
  assert.ok(quiz.questions.every((q) => q.track.artist === "A"));
  assert.ok(quiz.questions.every((q) => q.choices.length === 4));
});

test("制限時間：イントロクイズは難易度ごと、曲当てクイズは 15 秒で固定", () => {
  assert.deepEqual(["easy", "normal", "hard", "extreme"].map((d) => limitSecOf("intro", d as never)), [15, 12, 10, 8]);
  assert.deepEqual(["easy", "normal", "hard", "extreme"].map((d) => limitSecOf("guess", d as never)), [15, 15, 15, 15]);
});

test("曲当ての切り出し：最初から、15 秒が曲の終わりにちょうど収まる位置までのどこでも", () => {
  assert.equal(pickClipStart(200, () => 0), 0);
  assert.ok(Math.abs(pickClipStart(200, () => 0.9999999) - 185) < 1e-4); // 終わり（ケツ）ぎりぎりまで切り出せる
  assert.ok(Math.abs(pickClipStart(200, () => 0.5) - 92.5) < 1e-9);
  assert.equal(pickClipStart(10, () => 0.8), 0); // 15 秒より短い曲は 0 秒から
  for (let i = 0; i < 200; i += 1) {
    const start = pickClipStart(180, seeded(i + 1));
    assert.ok(start >= 0 && start + 15 <= 180);
  }
});

test("イントロの開始位置：始まりの無音が分かればそこから", () => {
  assert.equal(introStart(null), 0);
  assert.equal(introStart(0), 0);
  assert.ok(Math.abs(introStart(2) - 1.95) < 1e-9);
});

const question: Question = {
  track: song("a", "A"),
  choices: [{ id: "a", label: "A" }, { id: "b", label: "B" }, { id: "c", label: "C" }, { id: "d", label: "D" }],
  answerId: "a",
};

test("答え合わせ：正解・不正解・時間切れ", () => {
  assert.deepEqual(judge(question, "a", 3.2, 15), { trackId: "a", chosenId: "a", correct: true, timedOut: false, timeSec: 3.2 });
  assert.equal(judge(question, "b", 4, 15).correct, false);
  const out = judge(question, null, 99, 15);
  assert.equal(out.timedOut, true);
  assert.equal(out.timeSec, 15);
  assert.equal(judge(question, "a", 99, 15).timeSec, 15); // 制限時間を超えた分は数えない
});

test("曲当て：ミスで即終了。イントロ：ミスでは終わらない", () => {
  const miss = judge(question, "b", 4, 15);
  const hit = judge(question, "a", 4, 15);
  assert.equal(endsRun("guess", miss), true);
  assert.equal(endsRun("guess", hit), false);
  assert.equal(endsRun("intro", miss), false);
  assert.equal(endsRun("intro", judge(question, null, 0, 15)), false);
});

test("合計時間：イントロのミスは、制限時間＋3 秒", () => {
  const answers: Answer[] = [judge(question, "a", 2, 12), judge(question, "b", 5, 12), judge(question, null, 99, 12)];
  assert.equal(chargedSeconds("intro", answers[0], 12), 2);
  assert.equal(chargedSeconds("intro", answers[1], 12), 15);
  assert.equal(chargedSeconds("intro", answers[2], 12), 15);
  const result = summarize("intro", "normal", 3, answers);
  assert.equal(result.totalSec, 32);
  assert.equal(result.correct, 1);
  assert.equal(result.understanding, 33);
  assert.equal(result.cleared, true); // イントロは、全問に答え終えればクリア（ミスがあっても）
  assert.equal(result.averageSec, 2);
});

test("曲当て：全問正解でクリア、ミスで終わったら到達した数と、ミスした曲が残る", () => {
  const good = [judge(question, "a", 3, 15), judge(question, "a", 4, 15)];
  assert.equal(summarize("guess", "easy", 2, good).cleared, true);
  assert.equal(summarize("guess", "easy", 2, good).totalSec, 7);
  const failed = [judge(question, "a", 3, 15), judge({ ...question, track: song("z", "Z"), answerId: "z" }, "a", 4, 15)];
  const result = summarize("guess", "easy", 10, failed);
  assert.equal(result.correct, 1);
  assert.equal(result.cleared, false);
  assert.equal(result.failedAt, "z");
  assert.equal(result.answered, 2);
  assert.equal(result.understanding, 10); // 出題 10 問のうち 1 問。「答えた 2 問のうち 1 問」の 50% ではない
});

test("曲当て：16 問正解して 17 問目で間違えたら、「16 / 20」で、正答率は 80%", () => {
  const answers: Answer[] = [
    ...Array.from({ length: 16 }, () => judge(question, "a", 3, 15)),
    judge({ ...question, track: song("z", "Z"), answerId: "z" }, "a", 4, 15),
  ];
  const result = summarize("guess", "easy", 20, answers);
  assert.equal(result.correct, 16);
  assert.equal(result.answered, 17);
  assert.equal(questionsOf(result), 20);
  assert.equal(result.understanding, 80);
});

test("得点：正解数が最優先。同じ正解数なら、最後まで答え切った回、速い回の順", () => {
  const r = (correct: number, totalSec: number) => summarize("guess", "easy", 10, Array.from({ length: correct }, () => judge(question, "a", totalSec / correct, 15)));
  assert.equal(isBetter("guess", r(5, 20), r(4, 5)), true); // 正解が多いほうが、遅くても上
  assert.equal(isBetter("guess", r(5, 20), r(5, 30)), true); // 同じ正解数なら、速いほう
  assert.equal(isBetter("guess", r(5, 30), r(5, 20)), false);
  const i = (correct: number, sec: number) => summarize("intro", "easy", 10, Array.from({ length: 10 }, (_, n) => judge(question, n < correct ? "a" : "b", sec, 15)));
  assert.equal(isBetter("intro", i(10, 9), i(9, 1)), true); // イントロクイズも、1 問間違えた速い回より、全問正解の遅い回が上
  assert.equal(isBetter("intro", i(9, 1), i(10, 9)), false);
});

test("得点：全問正解は、速くても 1 問ミスして終わった回より必ず上", () => {
  const miss = { ...question, track: song("z", "Z"), answerId: "z" };
  const cleared = summarize("guess", "easy", 16, Array.from({ length: 16 }, () => judge(question, "a", 9, 15)));
  const ended = summarize("guess", "easy", 20, [...Array.from({ length: 16 }, () => judge(question, "a", 1, 15)), judge(miss, "a", 1, 15)]);
  assert.equal(cleared.correct, ended.correct);
  assert.equal(isBetter("guess", cleared, ended), true);
  assert.ok(scoreOf(cleared) > scoreOf(ended));
});

test("ランク：全問正解が S、ほかは正解の割合で A〜D", () => {
  const g = (correct: number, answered: number, planned: number, cleared: boolean) => gradeOf({ correct, answered, planned, cleared });
  assert.equal(g(10, 10, 10, true), "S");
  assert.equal(g(9, 10, 10, true), "A");
  assert.equal(g(7, 10, 10, true), "B");
  assert.equal(g(4, 10, 10, true), "C");
  assert.equal(g(3, 10, 10, true), "D");
  assert.equal(g(6, 7, 10, false), "C"); // 曲当てで 7 問目に間違えて終了（10 問のうち 6 問）
  assert.equal(g(0, 0, 10, false), "D");
});

test("答えが 0 件のとき：正答率 0・平均 0", () => {
  const result = summarize("intro", "easy", 10, []);
  assert.equal(result.understanding, 0);
  assert.equal(result.averageSec, 0);
  assert.equal(result.cleared, false);
});

test("最大コンボ：最後の問題の正解まで数える", () => {
  const a = (...flags: boolean[]) => flags.map((correct) => ({ correct }));
  assert.equal(maxStreakOf(a(false, true, true, true)), 3); // 最後の 3 問を連続で当てた
  assert.equal(maxStreakOf(a(true, true, false, true)), 2);
  assert.equal(maxStreakOf(a(true)), 1);
  assert.equal(maxStreakOf(a(false, false)), 0);
  assert.equal(maxStreakOf([]), 0);
});

test("得点の百分率：全問を一瞬で当てると 100%、0 問なら 0%。問題数が違っても比べられる", () => {
  const all = (n: number, sec: number) => summarize("intro", "easy", n, Array.from({ length: n }, () => judge(question, "a", sec, 15)));
  assert.equal(scorePercentOf(all(10, 0)), 100);
  assert.ok(scorePercentOf(all(10, 9)) > 98 && scorePercentOf(all(10, 9)) < 100); // 遅くても、全問正解なら 98% 以上
  assert.equal(scorePercentOf(summarize("intro", "easy", 10, Array.from({ length: 10 }, () => judge(question, "b", 1, 15)))), 0);
  const nine = summarize("intro", "easy", 10, Array.from({ length: 10 }, (_, i) => judge(question, i < 9 ? "a" : "b", 0, 15)));
  assert.ok(scorePercentOf(all(10, 14)) > scorePercentOf(nine)); // 1 問間違えた一瞬の回より、全問正解の遅い回が上
});

test("長い曲名の判定：全角は 28 字を超えたら、半角はその倍近くまで長いとみなさない", () => {
  assert.equal(isLongTitle("あ".repeat(28)), false);
  assert.equal(isLongTitle("あ".repeat(29)), true);
  assert.equal(isLongTitle("a".repeat(50)), false);
  assert.equal(isLongTitle("a".repeat(52)), true);
});
