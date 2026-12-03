import assert from "node:assert/strict";
import test from "node:test";
import { OVERLAP_MAX, OVERLAP_MIN, crossfadeVolumes, measureAudio, normalizedVolume, planCrossfade } from "./audioProfile";

const sampleRate = 8000;

function measured(amplitude: number, head = 0, tail = 0) {
  const samples = new Float32Array((head + 2 + tail) * sampleRate);
  samples.fill(amplitude, head * sampleRate, (head + 2) * sampleRate);
  const result = measureAudio([samples, samples.map((sample) => -sample)], sampleRate);
  assert(result);
  return result;
}

// テスト用の曲を作る：無音 → 立ち上がり（fadeIn 秒かけて大きくなる）→ しっかり鳴る → 消え際（fadeOut 秒かけて小さくなる）→ 無音
// 大きさは dB で直線的に変える（耳に自然なフェードと同じ）。音は 220Hz の正弦波
function song(o: { head?: number; fadeIn?: number; body?: number; fadeOut?: number; tail?: number; amplitude?: number }) {
  const { head = 0, fadeIn = 0, body = 20, fadeOut = 0, tail = 0, amplitude = 0.5 } = o;
  const total = head + fadeIn + body + fadeOut + tail;
  const samples = new Float32Array(Math.round(total * sampleRate));
  for (let i = 0; i < samples.length; i += 1) {
    const t = i / sampleRate;
    let db = -Infinity;
    if (t >= head && t < head + fadeIn) db = -60 * (1 - (t - head) / fadeIn);
    else if (t >= head + fadeIn && t < head + fadeIn + body) db = 0;
    else if (t >= head + fadeIn + body && t < total - tail) db = -60 * ((t - head - fadeIn - body) / fadeOut);
    samples[i] = Number.isFinite(db) ? amplitude * 10 ** (db / 20) * Math.sin(2 * Math.PI * 220 * t) : 0;
  }
  const result = measureAudio([samples, samples], sampleRate);
  assert(result);
  return result;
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
  const plan = planCrossfade(from, to, 1, 1);
  near(plan.skipTail, 4.95, 0.15); // 前の曲は、音が消えるところで重ね終わる
  near(plan.skipHead, 1.95, 0.15); // 次の曲は、音が鳴り始めるところから流す
});

test("だんだん小さくなって終わる曲：その長さだけ重ね、前の曲の音量は終わり近くまで保つ", () => {
  const from = song({ body: 20, fadeOut: 8 }); // 8 秒かけて 60 dB 小さくなって消えていく
  const to = song({ body: 20 });
  // 消え際＝しっかり鳴らなくなる（-6 dB、約 0.8 秒後）から、音として数えなくなる（-40 dB、約 5.3 秒後）まで＝約 4.5 秒。
  // それより後のごく小さい余韻は、次の曲がしっかり鳴っているあいだなので、重ねずに終わらせてよい
  near(from.outroSec, 8 * (40 - 6) / 60, 0.5);
  const plan = planCrossfade(from, to, 1, 1);
  near(plan.fadeSeconds, from.outroSec, 0.01);
  assert.equal(plan.fromShape, 2.5);
  // 重ね始めて半分の時点でも、前の曲は大きく残っている（二重に下げない）
  assert(crossfadeVolumes(0.5, plan.shape, 1, 1, 0.5, 0.5, plan.fromShape).from > 0.9);
});

test("急に切れて終わる曲：短く重ねる。次の曲がだんだん大きくなって始まるなら少し長く（最大 3 秒）", () => {
  const hardEnd = song({ body: 20 });
  const hardStart = song({ body: 20 });
  const softStart = song({ fadeIn: 6, body: 20 });
  assert(hardEnd.outroSec < OVERLAP_MIN, `急に切れる曲の消え際は短い: ${hardEnd.outroSec}`);
  near(planCrossfade(hardEnd, hardStart, 1, 1).fadeSeconds, OVERLAP_MIN, 0.01);
  near(planCrossfade(hardEnd, softStart, 1, 1).fadeSeconds, 3, 0.01);
  assert.equal(planCrossfade(hardEnd, hardStart, 1, 1).fromShape, 1);
  // だんだん大きくなって始まる曲は、早めに上げる
  assert(planCrossfade(hardEnd, softStart, 1, 1).shape <= 0.8);
});

test("重ねる長さは 10 秒まで。とても短い曲は、鳴っている長さの半分まで", () => {
  const longFade = song({ body: 30, fadeOut: 20 });
  near(planCrossfade(longFade, song({ body: 30 }), 1, 1).fadeSeconds, OVERLAP_MAX, 0.01);
  const short = song({ body: 2 });
  assert(planCrossfade(longFade, short, 1, 1).fadeSeconds <= 1.01);
});

test("重ねても振り切れず、普通の重ね方は音量の合計が保たれる", () => {
  const mix = crossfadeVolumes(0.5, 1, 1, 1, 1, 1);
  assert(Math.abs(mix.from + mix.to - 1) < 0.0001);
  const ends = crossfadeVolumes(1, 1, 1, 1, 0.5, 0.5, 2.5);
  assert(ends.from < 0.0001 && ends.to > 0.99);
});
