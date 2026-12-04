import assert from "node:assert/strict";
import test from "node:test";
import { addSpectrumAt, bandEdges, SPECTRUM_BANDS, spectrumCollector } from "./spectrum";

const sampleRate = 24000;
const tone = (hz: number, seconds = 0.125, amplitude = 0.5) =>
  Float32Array.from({ length: Math.round(seconds * sampleRate) }, (_, i) => amplitude * Math.sin((2 * Math.PI * hz * i) / sampleRate));
const bandOf = (hz: number) => bandEdges(sampleRate).findIndex((edge) => edge > hz) - 1;
const loudest = (values: ArrayLike<number>) => Array.from(values).indexOf(Math.max(...Array.from(values)));

// 1 区間ずつ違う音を渡して、まとめて計測する
function analyze(...blocks: Float32Array[]) {
  const collector = spectrumCollector(sampleRate);
  for (const samples of blocks) collector.add([samples], 0, samples.length);
  return collector.finish();
}

test("帯域は低いほうから高いほうへ並ぶ", () => {
  const edges = bandEdges(sampleRate);
  assert.equal(edges.length, SPECTRUM_BANDS + 1);
  assert.ok(edges.every((edge, i) => i === 0 || edge > edges[i - 1]));
});

test("鳴っている高さの帯域が強くなる", () => {
  const mixed = Float32Array.from(tone(100), (v, i) => v + tone(4000)[i]);
  const spectrum = analyze(mixed);
  assert.equal(spectrum.length, SPECTRUM_BANDS);
  assert.ok(spectrum[bandOf(100)] > 230);
  assert.ok(spectrum[bandOf(4000)] > 230);
  assert.ok(spectrum[bandOf(800)] < 40);
});

test("無音の区間は動かない", () => {
  const spectrum = analyze(tone(1000), new Float32Array(3000));
  assert.ok(spectrum.subarray(SPECTRUM_BANDS).every((v) => v === 0));
});

test("左右が逆位相でも、音として数える", () => {
  const left = tone(1000);
  const collector = spectrumCollector(sampleRate);
  collector.add([left, left.map((v) => -v)], 0, left.length);
  assert.ok(collector.finish()[bandOf(1000)] > 230);
});

test("再生位置の値を音量を掛けて足し、曲の外では何も足さない", () => {
  const spectrum = analyze(tone(100), tone(4000));
  const out = new Float32Array(SPECTRUM_BANDS);
  addSpectrumAt(spectrum, 0.125, 0.0625, 0.5, out);
  assert.ok(Math.abs(loudest(out) - bandOf(100)) <= 1); // 低音は解析の分解能の分だけ、隣の帯域にずれうる
  assert.ok(Math.max(...out) <= 0.5);
  out.fill(0);
  addSpectrumAt(spectrum, 0.125, 0.1875, 1, out);
  assert.ok(Math.abs(loudest(out) - bandOf(4000)) <= 1);
  out.fill(0);
  addSpectrumAt(spectrum, 0.125, 10, 1, out);
  assert.ok(out.every((v) => v === 0));
});

test("2 曲を重ねても 1 を超えない", () => {
  const spectrum = analyze(tone(100));
  const out = new Float32Array(SPECTRUM_BANDS);
  addSpectrumAt(spectrum, 0.125, 0.0625, 1, out);
  addSpectrumAt(spectrum, 0.125, 0.0625, 1, out);
  assert.equal(Math.max(...out), 1);
});
