import assert from "node:assert/strict";
import test from "node:test";
import { FADE_OUT_SECONDS, HARD_END_MAX, OVERLAP_MAX, OVERLAP_MIN, crossfadeVolumes, fadeAfterSeek, leadChanged, measureAudio, normalizedVolume, planCrossfade } from "./audioProfile";

const sampleRate = 8000;

function measured(amplitude: number, head = 0, tail = 0) {
  const samples = new Float32Array((head + 2 + tail) * sampleRate);
  samples.fill(amplitude, head * sampleRate, (head + 2) * sampleRate);
  const result = measureAudio([samples, samples.map((sample) => -sample)], sampleRate);
  assert(result);
  return result;
}

// テスト用の曲を、区間を並べて作る。[長さ（秒）, 始まりの dB, 終わりの dB]。dB が null の区間は無音。
// 大きさは dB で直線的に変える（耳に自然なフェードと同じ）。音は 220Hz の正弦波（noise が真なら雑音）
type Part = [seconds: number, fromDb: number | null, toDb?: number | null, noise?: boolean];
function build(parts: Part[], amplitude = 0.5) {
  const total = parts.reduce((sum, [sec]) => sum + sec, 0);
  const samples = new Float32Array(Math.round(total * sampleRate));
  let start = 0;
  let seed = 1;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  for (const [sec, fromDb, toDb = fromDb, noise = false] of parts) {
    const n = Math.round(sec * sampleRate);
    for (let k = 0; k < n; k += 1) {
      if (fromDb === null || toDb === null) continue;
      const db = fromDb + (toDb - fromDb) * (k / n);
      const t = (start + k) / sampleRate;
      samples[start + k] = amplitude * 10 ** (db / 20) * (noise ? random() : Math.sin(2 * Math.PI * 220 * t));
    }
    start += n;
  }
  const result = measureAudio([samples, samples], sampleRate);
  assert(result);
  return result;
}

// よく使う形：無音 → 立ち上がり → しっかり鳴る → 消え際 → 無音
function song(o: { head?: number; fadeIn?: number; body?: number; fadeOut?: number; tail?: number }) {
  const { head = 0, fadeIn = 0, body = 20, fadeOut = 0, tail = 0 } = o;
  const parts: Part[] = [];
  if (head) parts.push([head, null]);
  if (fadeIn) parts.push([fadeIn, -60, 0]);
  parts.push([body, 0]);
  if (fadeOut) parts.push([fadeOut, 0, -60]);
  if (tail) parts.push([tail, null]);
  return build(parts);
}

const near = (actual: number, expected: number, tolerance: number) =>
  assert(Math.abs(actual - expected) <= tolerance, `${actual} は ${expected} ± ${tolerance} のはず`);

test("曲の代表音量は前後の無音や逆位相のチャンネルで小さくならない", () => {
  const clean = measured(0.25);
  const padded = measured(0.25, 0.5, 0.75);
  assert.equal(clean.levelDb, padded.levelDb);
  assert.equal(padded.headSilence, 0.5);
  assert.equal(padded.tailSilence, 0.75);
  assert.equal(padded.headDb, padded.tailDb);
  assert.equal(measureAudio([new Float32Array(sampleRate)], sampleRate), null);
});

test("ノーマライズは違う代表音量を近づけ、設定音量ゼロを保つ", () => {
  const loud = measured(0.8);
  const soft = measured(0.16);
  assert(Math.abs(normalizedVolume(0.7, loud) * loud.peak - 0.07) < 0.0001);
  assert(Math.abs(normalizedVolume(0.7, soft) * soft.peak - 0.07) < 0.0001);
  assert.equal(normalizedVolume(0, soft), 0);
  assert.equal(normalizedVolume(0.7, null), 0.7);
});

test("終わりに 5 秒の無音がある曲：無音は長さに関係なく全部飛ばし、無音どうしを重ねない", () => {
  const from = song({ body: 20, tail: 5 }); // 急に切れて、5 秒の無音で終わる
  const to = song({ head: 2, body: 20 }); // 2 秒の無音から始まる
  near(from.tailSilence, 5, 0.15);
  near(to.headSilence, 2, 0.15);
  const plan = planCrossfade(from, to);
  near(plan.skipTail, 4.95, 0.15); // 前の曲は、音が消えるところで重ね終わる
  near(plan.skipHead, 1.95, 0.15); // 次の曲は、音が鳴り始めるところから流す
});

test("だんだん小さくなって終わる曲：消え際が短くても 6 秒は重ね、前の曲の音量は終わり近くまで保つ", () => {
  const from = song({ body: 20, fadeOut: 8 }); // 8 秒かけて 60 dB 小さくなって消えていく
  const to = song({ body: 20 });
  // 消え際＝しっかり鳴らなくなる（-6 dB、約 0.8 秒後）から、音として数えなくなる（-40 dB、約 5.3 秒後）まで＝約 4.5 秒。
  // それより後のごく小さい余韻は、次の曲がしっかり鳴っているあいだなので、重ねずに終わらせてよい
  near(from.outroSec, 8 * (40 - 6) / 60, 0.5);
  const plan = planCrossfade(from, to);
  near(plan.fadeSeconds, OVERLAP_MIN, 0.01);
  // 重ね始めて半分の時点でも、前の曲はほぼそのまま聞こえる（二重に下げない）
  assert(crossfadeVolumes(0.5, plan.shape, 1, 1, 0.5, 0.5, plan.fromShape).from > 0.95);
});

test("急に切れて終わる曲：6〜8 秒重ね、締めはほぼそのまま聞かせる。次の曲がゆっくり始まるほど長い", () => {
  const hardEnd = song({ body: 20 });
  const hardStart = song({ body: 20 });
  const softStart = song({ fadeIn: 6, body: 20 });
  assert(hardEnd.outroSec < FADE_OUT_SECONDS, `急に切れる曲の消え際は短い: ${hardEnd.outroSec}`);
  const plan = planCrossfade(hardEnd, hardStart);
  near(plan.fadeSeconds, OVERLAP_MIN, 0.15);
  near(planCrossfade(hardEnd, softStart).fadeSeconds, HARD_END_MAX, 0.01);
  const at = (p: number) => crossfadeVolumes(p, plan.shape, 1, 1, 0.4, 0.4, plan.fromShape);
  assert(at(0.75).from > 0.8, "残り 1.5 秒でも、前の曲の締めは大きいまま");
  assert(at(0.5).to < 0.45, "次の曲は、はじめは下に静かに入る");
  assert(at(1).from < 0.001 && at(1).to > 0.99);
});

test("重ねる長さは 10 秒まで。とても短い曲は、鳴っている長さの半分まで", () => {
  const longFade = song({ body: 30, fadeOut: 20 });
  near(planCrossfade(longFade, song({ body: 30 })).fadeSeconds, OVERLAP_MAX, 0.01);
  const short = song({ body: 2 });
  assert(planCrossfade(longFade, short).fadeSeconds <= 1.01);
});

test("重ねても振り切れず、普通の重ね方は音量の合計が保たれる", () => {
  const mix = crossfadeVolumes(0.5, 1, 1, 1, 1, 1);
  assert(Math.abs(mix.from + mix.to - 1) < 0.0001);
  const ends = crossfadeVolumes(1, 1, 1, 1, 0.5, 0.5, 2.5);
  assert(ends.from < 0.0001 && ends.to > 0.99);
});

test("曲の途中の無音は、終わりや始まりと取り違えない", () => {
  const withBreak = build([[10, 0], [3, null], [10, 0]]); // 途中で 3 秒止まる曲
  const plain = song({ body: 20 });
  near(withBreak.headSilence, 0, 0.15);
  near(withBreak.tailSilence, 0, 0.15);
  near(withBreak.audibleSec, 23, 0.2); // 途中の無音も、曲の中として数える
  near(withBreak.levelDb, plain.levelDb, 0.5); // 途中の無音で、代表音量は小さくならない
  assert(withBreak.outroSec < FADE_OUT_SECONDS, "途中の無音を、消え際と取り違えない");
});

test("最後に一音鳴らす曲（手前に 2 秒の間）：間を消え際と取り違えず、急に終わる曲として扱う", () => {
  const fakeEnding = build([[20, 0], [2, null], [0.5, 0], [0.5, 0, -45]]);
  assert(fakeEnding.outroSec < FADE_OUT_SECONDS, `消え際は最後の一音のぶんだけ: ${fakeEnding.outroSec}`);
  near(planCrossfade(fakeEnding, song({ body: 20 })).fadeSeconds, OVERLAP_MIN, 0.15);
});

test("終わりの 10 秒がほぼ一定の小さなノイズ：無音と同じに全部飛ばす（ノイズの大きさに関係なく）", () => {
  for (const noiseDb of [-35, -50]) {
    const hiss = build([[20, 0], [10, noiseDb, noiseDb, true]]);
    near(hiss.tailSilence, 10, 0.4);
    assert(hiss.outroSec < FADE_OUT_SECONDS, `ノイズを消え際と取り違えない（${noiseDb} dB）: ${hiss.outroSec}`);
  }
  // 始まりのノイズも同じ
  near(build([[6, -35, -35, true], [20, 0]]).headSilence, 6, 0.4);
});

test("本物のフェードアウトは、小さいところまでノイズと取り違えない（ゆっくりのフェードも）", () => {
  // 8 秒で 60 dB 下がるフェード：-40 dB より小さい最後の約 2.7 秒だけが無音で、それより前を削らない
  const fading = song({ body: 20, fadeOut: 8 });
  near(fading.tailSilence, 8 * 20 / 60, 0.3);
  near(fading.outroSec, 8 * (40 - 6) / 60, 0.5);
  // 20 秒かけて消えるゆっくりのフェードも、-30〜-40 dB のところをノイズと取り違えない
  const slow = song({ body: 30, fadeOut: 20 });
  near(slow.tailSilence, 20 * 20 / 60, 0.4);
  near(slow.outroSec, 20 * (40 - 6) / 60, 0.6);
});

// 曲のノリを測るためのテスト用の音。kick は 0.5 秒ごとの重い低音（120 BPM の四つ打ち）と、高い音のシャカシャカ
function groove(kind: "kick" | "soft", seconds = 8) {
  const samples = new Float32Array(seconds * sampleRate);
  let seed = 3;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  for (let k = 0; k < samples.length; k += 1) {
    const t = k / sampleRate;
    if (kind === "kick") {
      const beat = t % 0.5;
      samples[k] = 0.85 * Math.exp(-beat / 0.09) * Math.sin(2 * Math.PI * 55 * beat) + 0.12 * random();
    } else {
      samples[k] = 0.06 * (0.8 + 0.2 * Math.sin(2 * Math.PI * 0.25 * t)) * Math.sin(2 * Math.PI * 440 * t);
    }
  }
  const result = measureAudio([samples, samples], sampleRate);
  assert(result);
  return result.motion.drive;
}

test("曲のノリ：四つ打ちの大きい曲は高く、静かな曲は低い（演出の動きの大きさに使う）", () => {
  const kick = groove("kick");
  const soft = groove("soft");
  assert(kick > 0.65, `四つ打ち ${kick}`);
  assert(soft < 0.25, `静か ${soft}`);
  assert(kick <= 1 && soft >= 0);
});

test("盛り上がりの入り：静かなところから急に大きくなる瞬間を見つける（鳴り始め・一定の曲・ゆっくり大きくなる曲は数えない）", () => {
  const drop = build([[10, -24], [10, 0]]).motion.impacts;
  assert.equal(drop.length, 1);
  near(drop[0].time, 10, 0.25);
  assert(drop[0].strength > 0.7);
  assert.equal(build([[20, 0]]).motion.impacts.length, 0);
  assert.equal(build([[3, null], [15, 0]]).motion.impacts.length, 0);
  assert.equal(build([[20, -24, 0]]).motion.impacts.length, 0);
  const small = build([[10, -8], [10, 0]]).motion.impacts;
  assert.equal(small.length, 1);
  assert(small[0].strength < drop[0].strength);
});

test("盛り上がりの入りは、近すぎるものを 1 つにまとめる", () => {
  const twice = build([[8, -24], [2, 0], [1, -24], [9, 0], [8, -24], [10, 0]]).motion.impacts;
  assert.equal(twice.length, 2);
  near(twice[0].time, 8, 0.25);
  near(twice[1].time, 28, 0.25);
});

test("拍：四つ打ちの曲からテンポを測り、拍の無い曲は拍を読まない（Dpgk-Remix に使う）", () => {
  const samples = new Float32Array(40 * sampleRate);
  let seed = 5;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  for (let k = 0; k < samples.length; k += 1) {
    const t = k / sampleRate;
    const beat = (t + 0.2) % (60 / 126); // 126 BPM の四つ打ち
    samples[k] = 0.85 * Math.exp(-beat / 0.09) * Math.sin(2 * Math.PI * 55 * beat) + 0.05 * random();
  }
  const kick = measureAudio([samples, samples], sampleRate);
  assert(kick?.beat, "四つ打ちの拍");
  assert(Math.abs(kick.beat.bpm - 126) < 0.8, `テンポ ${kick.beat.bpm}`);
  assert(kick.beat.confidence > 0.25, `確かさ ${kick.beat.confidence}`);
  const tone = Float32Array.from({ length: 40 * sampleRate }, (_, k) => 0.3 * Math.sin((2 * Math.PI * 440 * k) / sampleRate));
  const flat = measureAudio([tone, tone], sampleRate);
  assert(flat);
  assert(!flat.beat || flat.beat.confidence < 0.25, `拍の無い音の確かさ ${flat.beat?.confidence}`);
});

test("画面の切り替えは、音の主役が入れ替わるとき（自動のつなぎは終わりの手前、左右対称なら真ん中）", () => {
  const plan = planCrossfade(song({ body: 20 }), song({ body: 20 }));
  const at = (shape: number, fromShape: number) => {
    let p = 0;
    while (p < 1 && !leadChanged(p, shape, fromShape)) p += 0.001;
    return p;
  };
  near(at(plan.shape, plan.fromShape), 0.767, 0.01);
  near(at(1, 1), 0.5, 0.002);
  assert(!leadChanged(0, plan.shape, plan.fromShape) && leadChanged(1, plan.shape, plan.fromShape));
});

test("再生位置を重なりの区間へ動かしたら、まず今の曲を聞かせて、残りの後ろ半分で重ねる", () => {
  assert.equal(fadeAfterSeek(6, 0, 40), 6); // 区間の外へ動かした：いつもの長さ
  assert.equal(fadeAfterSeek(6, 0, 4), 2); // 残り 4 秒の位置：はじめの 2 秒は今の曲だけ
  assert.equal(fadeAfterSeek(6, 2, 5), 1.5); // 終わりの無音 2 秒は数えない
  assert.equal(fadeAfterSeek(6, 3, 2), 0); // 無音の中へ動かした：重ねない
});

