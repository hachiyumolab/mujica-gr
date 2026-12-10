import { test } from "node:test";
import assert from "node:assert/strict";
import { buildupBars, candidates, chooseTechnique, planSkip, planTechnique, type FxSide } from "./djfxPlan";

const beat = (bpm: number, confidence = 0.6) => ({ bpm, confidence, head: { offset: 0.5, downbeat: 0.5 }, tail: { offset: 0.5, downbeat: 0.5 } });

const side = (patch: Partial<FxSide> = {}): FxSide => ({
  beat: null, headSilence: 0.3, introSec: 1, outroSec: 2, audibleSec: 200, drive: 0.3, impacts: [], duration: 201, ...patch,
});

const always = (value: number) => () => value;

// 出だしが静かな曲（鳴り始めの 3 秒が、代表音量より約 20 dB 小さい）
const softStart = (patch: Partial<FxSide> = {}) => side({
  level: Array.from({ length: 2000 }, (_, i) => (i < 33 ? 0.11 : 0.55)), stepSeconds: 0.1, ...patch,
});

test("すっと終わる曲 → 出だしが大きい曲：ブレーキ・リバース。ノリがあれば回す・こするも", () => {
  assert.deepEqual(candidates(side({ outroSec: 0.5 }), side()), ["brake", "reverse"]);
  assert.deepEqual(candidates(side({ outroSec: 0.5, drive: 0.8 }), side({ drive: 0.8 })), ["brake", "reverse", "backspin", "scratch"]);
});

test("すっと終わる曲 → 出だしが静かな曲：エコーアウトだけ（派手な技で突っ込まない）", () => {
  assert.deepEqual(candidates(side({ outroSec: 0.5, drive: 0.8, beat: beat(128) }), softStart({ drive: 0.8, beat: beat(128) })), ["echoOut"]);
});

test("だんだん消える曲：リバーブウォッシュ。出だしが大きくテンポが近ければ、フィルターも", () => {
  const from = side({ outroSec: 8, beat: beat(120), drive: 0.8 });
  assert.deepEqual(candidates(from, side({ drive: 0.8 })), ["reverbWash"]);
  assert.ok(candidates(from, side({ beat: beat(122) })).includes("filterSwap"));
  assert.ok(candidates(from, side({ beat: beat(61) })).includes("filterSwap")); // 半分のテンポは、同じと数える
  assert.ok(!candidates(from, side({ beat: beat(140) })).includes("filterSwap"));
  assert.ok(!candidates(from, softStart({ beat: beat(120) })).includes("filterSwap"));
});

test("盛り上がりの入りがあれば、出だしが静かでもインパクト・ループロールを使う（入りから鳴らすため）", () => {
  const got = candidates(side({ outroSec: 0.5 }), softStart({ impacts: [{ time: 12, strength: 0.8 }] }));
  assert.ok(got.includes("impact") && got.includes("buildup"));
});

test("大技のあとは、すっと終わる曲ならエコーアウトかリバース。同じ技は続けない", () => {
  const from = side({ outroSec: 0.5 });
  const got = new Set([0, 0.99].map((value) => chooseTechnique(from, side(), { recent: ["brake"], random: always(value) })));
  assert.deepEqual([...got].sort(), ["echoOut", "reverse"]);
  assert.equal(chooseTechnique(side({ outroSec: 8 }), side(), { recent: ["reverbWash"], random: always(0) }), "echoOut");
});

test("拍がはっきりした曲どうしなら、ループロールも候補。拍があいまいなら入れない（迷ったら控えめ）", () => {
  assert.ok(candidates(side({ beat: beat(128), outroSec: 0.4 }), side({ beat: beat(126) })).includes("buildup"));
  assert.ok(!candidates(side({ beat: beat(128, 0.3), outroSec: 0.4 }), side({ beat: beat(126) })).includes("buildup"));
});

test("次の曲に盛り上がりの入りがあれば、インパクトも候補", () => {
  assert.ok(candidates(side({ outroSec: 0.4 }), side({ impacts: [{ time: 12, strength: 0.8 }] })).includes("impact"));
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

test("時間割：技の始まりは前の曲が鳴り始めてから、ファイルが終わる前", () => {
  const from = side({ outroSec: 0.4 });
  for (const technique of ["echoOut", "brake", "backspin", "reverse", "scratch", "impact", "buildup", "reverbWash"] as const) {
    const plan = planTechnique(technique, from, side());
    assert.ok(plan, technique);
    assert.ok(plan.fromAt + Math.min(plan.timeline.fxStart, plan.timeline.toEntry) >= from.headSilence + 2, technique);
    assert.ok(plan.fromAt + Math.min(plan.timeline.fxStart, plan.timeline.toEntry) <= from.duration, technique);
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

// 鳴り終わりに ring 秒の余韻がある曲：しっかり鳴るのは loudEnd まで。そこから、無音になる所まで下がる
function ringing(ring: number, loudEnd = 190): FxSide {
  const step = 0.125;
  const level = new Float32Array(Math.round(201 / step));
  for (let i = 0; i < level.length; i += 1) {
    const t = i * step;
    level[i] = t < loudEnd ? 0.6 : t < loudEnd + ring ? 0.2 - 0.15 * ((t - loudEnd) / ring) : 0;
  }
  return side({ headSilence: 0, audibleSec: loudEnd + ring, outroSec: ring, duration: loudEnd + ring + 1, level, stepSeconds: step, drive: 0.8, beat: beat(120) });
}
const ALL = ["echoOut", "filterSwap", "reverbWash", "backspin", "brake", "scratch", "reverse", "buildup", "impact"] as const;

test("余韻の長い曲には、助走で盛り上げる技（ループロール・インパクト）を掛けない", () => {
  const from = ringing(6);
  const to = side({ beat: beat(120), drive: 0.8, impacts: [{ time: 12, strength: 0.8 }] });
  for (const technique of ["buildup", "impact"] as const) {
    assert.equal(planTechnique(technique, from, to), null, technique);
    assert.ok(!candidates(from, to).includes(technique), technique);
  }
});

// ringing の曲が、代表音量より 20 dB 下を切る位置（しっかり鳴り終わってから、余韻の約 6 割の所）
const hitOf = (ring: number) => 190 + 0.593 * ring;

test("こだま・残響・フィルターは、余韻が聞こえなくなるまで前の曲を切らない", () => {
  for (const ring of [0.25, 1, 3, 8]) {
    const from = ringing(ring);
    const end = 190 + ring;
    for (const technique of ["echoOut", "filterSwap", "reverbWash", "impact", "buildup"] as const) {
      const plan = planTechnique(technique, from, side({ beat: beat(120) }));
      if (!plan) continue;
      const label = `${technique} 余韻 ${ring} 秒`;
      if (technique === "buildup") assert.ok(plan.fromAt >= 190 - 0.13, `${label} ${plan.fromAt}`); // 刻んで落とすので、しっかり鳴る所の終わりで
      else assert.ok(plan.fromAt + Math.max(0, plan.timeline.fromExit) >= end - 0.13, `${label} ${plan.fromAt}`);
    }
  }
});

test("ディスクの技は、音が 20 dB 下を切った所で掛ける（消えきるのを待たない・大きいうちには切らない）", () => {
  for (const ring of [0.25, 1, 3, 8]) {
    const from = { ...ringing(ring), beat: null }; // 拍が読めない曲は、音の大きさだけで決まる
    for (const technique of ["backspin", "brake", "scratch", "reverse"] as const) {
      const plan = planTechnique(technique, from, side({ beat: beat(120) }));
      assert.ok(plan, `${technique} ${ring}`);
      // 掛かり始め。ブレーキは、止めながら鳴らす音の分（0.45 秒）だけ手前
      const onset = plan.fromAt + Math.min(0, plan.timeline.fxStart) + (technique === "brake" ? 0.45 : 0);
      assert.ok(Math.abs(onset - hitOf(ring)) <= 0.13, `${technique} 余韻 ${ring} 秒 ${onset}`);
    }
  }
});

test("ディスクの技に使う音が小さい曲は持ち上げる（技が弱く聞こえない）。大きい曲はそのまま", () => {
  const quiet = planTechnique("scratch", ringing(8), side());
  const loud = planTechnique("scratch", side({ outroSec: 0.4 }), side());
  assert.ok(quiet && (quiet.timeline.boost ?? 1) > 2 && (quiet.timeline.boost ?? 1) <= 3, `${quiet?.timeline.boost}`);
  assert.ok(loud && (loud.timeline.boost ?? 1) === 1, `${loud?.timeline.boost}`);
});

test("ギュイーン系は、次の曲を頭から入れる", () => {
  const to = side({ headSilence: 0.4, introSec: 12, duration: 200 });
  for (const technique of ["backspin", "brake", "scratch", "reverse"] as const) {
    const plan = planTechnique(technique, ringing(0.25), to);
    assert.ok(plan && Math.abs(plan.toStart - 0.35) < 1e-9, `${technique} ${plan?.toStart}`);
  }
});

test("ギュイーン系：終わりが急な曲は、鳴り終わるすぐ手前まで引っ張る。ブレーキは、最後に鳴った音を止める", () => {
  const from = side({ outroSec: 0.4, audibleSec: 200, headSilence: 0.3, duration: 201 }); // 鳴り終わるのは 200.3 秒。波形が無いので、消え際の 0.4 秒手前を使う
  const back = planTechnique("backspin", from, side());
  const brake = planTechnique("brake", from, side());
  assert.ok(back && Math.abs(back.fromAt - 199.9) < 1e-6, `${back?.fromAt}`);
  assert.ok(brake && Math.abs(brake.fromAt - 199.45) < 1e-6, `${brake?.fromAt}`);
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
  for (const technique of ["buildup", "impact", "reverbWash", "scratch", "backspin"] as const) {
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

test("入りの「ドン」がある技は、鳴り終わるまで終えない（途中で終えると、ぷつっと切れる）", () => {
  for (const technique of ["echoOut", "reverse", "brake"] as const) {
    const plan = planTechnique(technique, side({ outroSec: 0.4 }), side());
    assert.ok(plan && plan.timeline.end >= plan.timeline.toEntry + 3 - 1e-9, `${technique} ${plan?.timeline.end}`);
  }
  for (const value of [0, 0.5, 0.99]) {
    const tl = planSkip({ recent: [], random: always(value) }, null);
    if (tl.entrance > 0) assert.ok(tl.end >= tl.toEntry + 1.1 - 1e-9, `${tl.technique} ${tl.end}`);
  }
});

test("フィルターの重ねは、だんだん消える曲だけ。次の曲は、前の曲がしっかり鳴り終わってから入れる", () => {
  assert.equal(planTechnique("filterSwap", side({ outroSec: 0.4 }), side()), null);
  for (const ring of [3, 6, 10]) {
    const plan = planTechnique("filterSwap", ringing(ring), side({ beat: beat(120) }));
    assert.ok(plan, `${ring}`);
    assert.ok(plan.fromAt + plan.timeline.toEntry >= 190 - 0.13, `余韻 ${ring} 秒：次の曲の入り ${plan.fromAt + plan.timeline.toEntry}`);
    assert.ok(plan.fromAt + plan.timeline.fromExit >= 190 + ring - 0.13, `余韻 ${ring} 秒：前の曲の消え際`);
  }
});

test("拍が読める曲では、ディスクの技を拍の頭で打ち、次の曲も拍の切れ目で入る。しっかり鳴り終わる前には打たない", () => {
  for (const bpm of [75, 120, 168]) {
    const length = 60 / bpm;
    const offGrid = (t: number) => { const k = (t - 170.1) / length; return Math.abs(k - Math.round(k)) * length; };
    const from = { ...ringing(1), beat: { ...beat(bpm), confidence: 0.3, tail: { downbeat: 170.1, offset: 170.1 } } };
    for (const technique of ["backspin", "brake", "scratch", "reverse"] as const) {
      const plan = planTechnique(technique, from, side());
      assert.ok(plan, `${technique} ${bpm}`);
      const strike = plan.fromAt + Math.min(0, plan.timeline.fxStart);
      assert.ok(offGrid(strike) < 1e-6, `${technique} ${bpm} BPM：打つ瞬間 ${strike}`);
      assert.ok(strike >= 190 - (technique === "brake" ? 0.45 : 0) - 0.04, `${technique} ${bpm} BPM：早すぎる ${strike}`);
      // こする・逆再生は S、回す・止める技は toEntry で次の曲が入る
      const entry = plan.fromAt + plan.timeline.toEntry;
      if (technique !== "reverse" || length <= 0.6) assert.ok(offGrid(entry) < 1e-6, `${technique} ${bpm} BPM：次の曲 ${entry}`);
    }
  }
});
