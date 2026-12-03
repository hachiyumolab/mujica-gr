import assert from "node:assert/strict";
import test from "node:test";
import { crossfadeVolumes, measureAudio, normalizedVolume, planCrossfade } from "./audioProfile";

const sampleRate = 8000;

function measured(amplitude: number, head = 0, tail = 0) {
  const samples = new Float32Array((head + 2 + tail) * sampleRate);
  samples.fill(amplitude, head * sampleRate, (head + 2) * sampleRate);
  const result = measureAudio([samples, samples.map((sample) => -sample)], sampleRate);
  assert(result);
  return result;
}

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

test("曲間の重ね方が前後のレベルと無音で変わり、重ねても振り切れない", () => {
  const loud = measured(0.9, 0, 0.75);
  const soft = measured(0.015, 1, 0);
  const intoLoud = planCrossfade(soft, loud, 1, 1);
  const intoSoft = planCrossfade(loud, soft, 1, 1);
  const quiet = planCrossfade(soft, soft, 1, 1);
  assert(intoLoud.shape > 1 && intoSoft.shape < 1);
  assert(intoSoft.fadeSeconds > quiet.fadeSeconds);
  assert.equal(intoSoft.skipHead, 0.85);
  assert.equal(intoSoft.skipTail, 0.6);
  const mix = crossfadeVolumes(0.5, 1, 1, 1, 1, 1);
  assert(Math.abs(mix.from + mix.to - 1) < 0.0001);
});
