// 拍の推定を、作った音（キックの並び）で確かめる
import assert from "node:assert/strict";
import test from "node:test";
import { BEAT_HOP_SECONDS, estimateBeat, onsetEnvelope } from "./beat";

const hop = BEAT_HOP_SECONDS;

// bpm のキックを seconds 秒ぶん並べた、10 ミリ秒ごとの低音の強さ。小節の頭（4 拍ごと）は強く鳴らす。start 秒から鳴り始める
function kicks(bpm: number, seconds: number, start = 0.5, accentBeat = 0) {
  const energy = new Float64Array(Math.round(seconds / hop)).fill(0.001);
  for (let k = 0; ; k += 1) {
    const at = start + (k * 60) / bpm;
    const i = Math.round(at / hop);
    if (i >= energy.length) break;
    const loud = k % 4 === accentBeat ? 2 : 1;
    for (let d = 0; d < 4 && i + d < energy.length; d += 1) energy[i + d] += loud * 0.6 ** d;
  }
  return energy;
}

// 拍の位置 t が、start から 60/bpm 刻みの格子に乗っているか（誤差 tolerance 秒以内）
function onGrid(t: number, bpm: number, start: number, step: number, tolerance: number) {
  const unit = (60 / bpm) * step;
  const off = (((t - start) % unit) + unit) % unit;
  return Math.min(off, unit - off) <= tolerance;
}

test("一定のキックから、テンポと拍の位置を推定する", () => {
  for (const bpm of [90, 120, 128, 140, 174]) {
    const onset = onsetEnvelope(kicks(bpm, 90));
    const beat = estimateBeat(onset, hop);
    assert.ok(beat, `${bpm}`);
    assert.ok(Math.abs(beat.bpm - bpm) < 0.6, `${bpm} → ${beat.bpm}`);
    assert.ok(beat.confidence > 0.4, `${bpm} の確かさ ${beat.confidence}`);
    assert.ok(onGrid(beat.head.offset, bpm, 0.5, 1, 0.015), `${bpm} の始まりの拍 ${beat.head.offset}`);
    assert.ok(onGrid(beat.tail.offset, bpm, 0.5, 1, 0.015), `${bpm} の終わりの拍 ${beat.tail.offset}`);
  }
});

test("強く鳴る拍を、小節の頭とする", () => {
  const bpm = 128;
  const beat = estimateBeat(onsetEnvelope(kicks(bpm, 90, 0.5, 2)), hop);
  assert.ok(beat);
  const first = 0.5 + (2 * 60) / bpm; // 3 拍目（番号 2）から 4 拍ごとが強い
  assert.ok(onGrid(beat.head.downbeat, bpm, first, 4, 0.015), `始まりの小節の頭 ${beat.head.downbeat}`);
  assert.ok(onGrid(beat.tail.downbeat, bpm, first, 4, 0.015), `終わりの小節の頭 ${beat.tail.downbeat}`);
});

test("拍の無い音（ばらばらの雑音）は、拍がはっきりしない", () => {
  let seed = 3;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const energy = Float64Array.from({ length: 6000 }, () => random());
  const beat = estimateBeat(onsetEnvelope(energy), hop);
  assert.ok(!beat || beat.confidence < 0.25, `確かさ ${beat?.confidence}`);
});

test("短すぎる音は推定しない", () => {
  assert.equal(estimateBeat(onsetEnvelope(kicks(120, 6)), hop), null);
});
