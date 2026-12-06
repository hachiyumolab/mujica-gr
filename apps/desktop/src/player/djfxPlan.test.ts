import { test } from "node:test";
import assert from "node:assert/strict";
import { buildupBars, candidates, chooseTechnique, planSkip, planTechnique, type FxSide } from "./djfxPlan";

const beat = (bpm: number, confidence = 0.6) => ({ bpm, confidence, head: { offset: 0.5, downbeat: 0.5 }, tail: { offset: 0.5, downbeat: 0.5 } });

const side = (patch: Partial<FxSide> = {}): FxSide => ({
  beat: null, headSilence: 0.3, introSec: 1, outroSec: 2, audibleSec: 200, drive: 0.3, impacts: [], duration: 201, ...patch,
});

const always = (value: number) => () => value;

test("急に終わる曲は、エコーアウト・ブレーキ・リバースが候補", () => {
  assert.deepEqual(candidates(side({ outroSec: 0.5 }), side()), ["echoOut", "brake", "reverse"]);
});

test("だんだん消える曲は、フィルター＋ベーススワップ・リバーブウォッシュが候補", () => {
  assert.deepEqual(candidates(side({ outroSec: 8 }), side()), ["filterSwap", "reverbWash"]);
});

test("拍がはっきりした曲どうしなら、ループロールも候補。拍があいまいなら入れない（迷ったら控えめ）", () => {
  assert.ok(candidates(side({ beat: beat(128) }), side({ beat: beat(126) })).includes("buildup"));
  assert.ok(!candidates(side({ beat: beat(128, 0.3) }), side({ beat: beat(126) })).includes("buildup"));
});

test("次の曲に盛り上がりの入りがあれば、インパクトも候補", () => {
  assert.ok(candidates(side(), side({ impacts: [{ time: 12, strength: 0.8 }] })).includes("impact"));
  // 始まりに近すぎる・弱いものは使わない
  assert.ok(!candidates(side(), side({ impacts: [{ time: 1, strength: 0.8 }, { time: 12, strength: 0.2 }] })).includes("impact"));
});

test("直前と同じ技は選ばない", () => {
  for (const value of [0, 0.3, 0.6, 0.99]) {
    const chosen = chooseTechnique(side({ outroSec: 0.5 }), side(), { recent: ["echoOut"], random: always(value) });
    assert.notEqual(chosen, "echoOut");
  }
});

test("大技のあと 2 回は、控えめな技にする", () => {
  const from = side({ outroSec: 0.5, beat: beat(128), drive: 0.8 });
  const to = side({ beat: beat(128), drive: 0.8 });
  for (const value of [0, 0.25, 0.5, 0.75, 0.99]) {
    const chosen = chooseTechnique(from, to, { recent: ["echoOut", "backspin"], random: always(value) });
    assert.ok(["echoOut", "filterSwap", "reverbWash", "reverse"].includes(chosen), chosen);
  }
});

test("時間割：技の始まりは前の曲が鳴り始めてから、切り替えは曲の終わりより前", () => {
  const from = side({ outroSec: 0.4 });
  for (const technique of ["echoOut", "brake", "backspin", "reverse", "scratch", "impact", "buildup", "reverbWash", "filterSwap"] as const) {
    const plan = planTechnique(technique, from, side());
    assert.ok(plan, technique);
    assert.ok(plan.fromAt + Math.min(plan.timeline.fxStart, plan.timeline.toEntry) >= from.headSilence + 2, technique);
    assert.ok(plan.fromAt <= from.duration, technique);
    assert.ok(plan.release >= 0 && plan.handoff >= 0, technique);
  }
});

test("エコーアウトは、締めを最後まで聞かせてから、こだまさせる", () => {
  const from = side({ outroSec: 0.4 });
  const plan = planTechnique("echoOut", from, side());
  assert.ok(plan && plan.fromAt >= from.headSilence + from.audibleSec - from.outroSec);
});

test("次の曲にいきなり入る技は、入ってすぐ途切れる所（ブレイク）を避ける", () => {
  const step = 0.125;
  const level = new Float32Array(400).fill(0.8);
  // 1.25〜2.5 秒のあいだ、一瞬止まる
  for (let i = Math.round(1.25 / step); i < Math.round(2.5 / step); i += 1) level[i] = 0.05;
  const to = side({ headSilence: 0, introSec: 1, level, stepSeconds: step });
  // ギュイーン系は頭から入れるので、ここはインパクト（盛り上がりの入りが無いとき、次の曲の鳴り始めの小節の頭から）で確かめる
  const plan = planTechnique("impact", side({ outroSec: 0.4 }), to);
  assert.ok(plan && plan.toStart >= 2.5, `${plan?.toStart}`);
});

test("ギュイーン系は、前の曲を最後まで引っ張り（消え際を残し）、次の曲を頭から入れる", () => {
  const step = 0.125;
  // 前の曲：10 秒かけて消えていく終わり（鳴っているのは 0.3 秒〜200.3 秒。最後の 10 秒で強さが 0.6 → 0）
  const fade = new Float32Array(1700).fill(0.6);
  const fadeStart = Math.round(190.3 / step);
  for (let i = fadeStart; i < fade.length; i += 1) fade[i] = Math.max(0, 0.6 * (1 - (i - fadeStart) * step / 10));
  const from = side({ outroSec: 10, audibleSec: 200, headSilence: 0.3, duration: 201, level: fade, stepSeconds: step });
  // 次の曲：始まりに 12 秒のイントロ
  const to = side({ headSilence: 0.4, introSec: 12, duration: 200 });
  const fullEnd = from.headSilence + from.audibleSec - from.outroSec; // 190.3：しっかり鳴らなくなる位置
  for (const technique of ["backspin", "brake", "scratch", "reverse"] as const) {
    const plan = planTechnique(technique, from, to);
    assert.ok(plan, technique);
    // 消え際（190.3〜200.3 秒）を、まるごと切らない。強さが 0.25 を下回る少し手前（約 196 秒）まで引っ張る
    assert.ok(plan.fromAt > fullEnd + 4, `${technique} 前の曲 ${plan.fromAt}`);
    assert.ok(plan.fromAt <= 200.3 - 0.05, `${technique} 前の曲 ${plan.fromAt}`);
    // イントロを飛ばさない：次の曲の鳴り始め（0.4 秒）の少し手前から
    assert.ok(Math.abs(plan.toStart - 0.35) < 1e-9, `${technique} 次の曲 ${plan.toStart}`);
  }
});

test("ギュイーン系：終わりが急な曲は、鳴り終わるすぐ手前まで引っ張る。ブレーキだけ、止まるための音を残す", () => {
  const from = side({ outroSec: 0.4, audibleSec: 200, headSilence: 0.3, duration: 201 }); // 鳴り終わるのは 200.3 秒
  const back = planTechnique("backspin", from, side());
  const brake = planTechnique("brake", from, side());
  assert.ok(back && back.fromAt > 199.9 && back.fromAt <= 200.3, `${back?.fromAt}`);
  assert.ok(brake && brake.fromAt <= 200.3 - 0.45 + 1e-9 && brake.fromAt > 199.5, `${brake?.fromAt}`);
});

test("ギュイーン系：拍が読めれば、切り替えは拍に合わせ、最後の 1 拍より多くは切らない", () => {
  const from = side({ beat: beat(120), outroSec: 0.4, audibleSec: 200, headSilence: 0.3, duration: 201 });
  const plan = planTechnique("scratch", from, side({ beat: beat(120) }));
  assert.ok(plan);
  assert.ok(plan.fromAt <= 200.3 && plan.fromAt > 200.3 - 0.5 - 0.06, `${plan.fromAt}`); // 120 BPM：1 拍 0.5 秒
  assert.ok(Math.abs(((plan.fromAt - 0.5) / 0.5) - Math.round((plan.fromAt - 0.5) / 0.5)) < 1e-9); // 拍の位置（offset 0.5）にいる
});

test("「次の曲」を押したときは、待たせない短い技で、直前の技は使わない", () => {
  for (const value of [0, 0.5, 0.99]) {
    const tl = planSkip({ recent: ["backspin"], random: always(value) }, null);
    assert.notEqual(tl.technique, "backspin");
    assert.ok(tl.toEntry <= 1, `${tl.toEntry}`);
  }
});

test("ループロール→ライザー→ドロップの助走は、10 秒以上のいちばん短い偶数小節（4〜12 小節）", () => {
  assert.equal(buildupBars(0.5), 6); // 120 BPM：1 小節 2 秒 → 6 小節＝12 秒
  assert.equal(buildupBars(60 / 200), 10); // 速い曲は小節が短いので多め（1.2 秒 × 10 小節）
  assert.equal(buildupBars(60 / 78), 4); // 遅い曲でも 4 小節は溜める
  assert.equal(buildupBars(60 / 100), 6); // 4 小節（9.6 秒）では短いので 6 小節（14.4 秒）
  const plan = planTechnique("buildup", side({ outroSec: 0.4, beat: beat(120) }), side({ beat: beat(120) }));
  assert.ok(plan && Math.abs(plan.timeline.fxStart + 12) < 1e-9, `${plan?.timeline.fxStart}`);
});

test("次の曲が入ってくる側の演出：切り替えで次の曲がいきなり始まる技には付ける。技そのものが入り方を作るものには付けない", () => {
  const from = side({ outroSec: 0.4, beat: beat(128) });
  const to = side({ beat: beat(128), impacts: [{ time: 12, strength: 0.8 }] });
  for (const technique of ["echoOut", "reverse", "brake"] as const) {
    const plan = planTechnique(technique, from, to);
    assert.ok(plan && plan.timeline.entrance > 0, technique);
  }
  for (const technique of ["buildup", "impact", "filterSwap", "reverbWash", "scratch", "backspin"] as const) {
    const plan = planTechnique(technique, from, to);
    assert.equal(plan?.timeline.entrance, 0, technique);
  }
  // 「次の曲」を押したときは、ブレーキ・エコーアウトには付き、バックスピンには付かない（技のほうの扱いと同じ）
  for (const value of [0, 0.5, 0.99]) {
    const tl = planSkip({ recent: [], random: always(value) }, null);
    assert.equal(tl.entrance > 0, tl.technique !== "backspin", tl.technique);
  }
});

test("「前の曲」へ戻るときは、バックスピン・ブレーキだけ（エコーアウトは使わない）。直前と同じ技は避ける", () => {
  for (const value of [0, 0.3, 0.6, 0.99]) {
    const tl = planSkip({ recent: [], random: always(value), backward: true }, null);
    assert.ok(["backspin", "brake"].includes(tl.technique), tl.technique);
    const next = planSkip({ recent: ["backspin"], random: always(value), backward: true }, null);
    assert.equal(next.technique, "brake");
    const other = planSkip({ recent: ["brake"], random: always(value), backward: true }, null);
    assert.equal(other.technique, "backspin");
  }
});

test("手で曲を送るときは、長く鳴り続けるものを短く切り上げる（quick）。自動のつなぎには付けない", () => {
  for (const value of [0, 0.5, 0.99]) {
    const tl = planSkip({ recent: [], random: always(value) }, null);
    assert.equal(tl.quick, true);
    assert.ok(tl.end <= 2, `${tl.technique} ${tl.end}`); // 技が終わるまで、2 秒以内（こだまの余韻は別に、短く鳴らし切る）
    assert.ok(tl.echoDelay <= 0.3);
  }
  const auto = planTechnique("echoOut", side({ outroSec: 0.4 }), side());
  assert.ok(auto && !auto.timeline.quick);
});
