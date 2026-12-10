// Dpgk-Remix のつなぎ方の計画を確かめる
import assert from "node:assert/strict";
import test from "node:test";
import type { Beat } from "./beat";
import { CUT_SECONDS, planRemix, tempoMultiple, type RemixSide } from "./remix";

// bpm で、start 秒に小節の頭がある拍の格子。headAt・tailAt は、それぞれの範囲の最初の小節の頭
function beat(bpm: number, start: number, length: number, confidence = 0.8): Beat {
  const bar = (60 / bpm) * 4;
  const tailBar = start + Math.floor((length - 30 - start) / bar) * bar;
  return { bpm, confidence, head: { offset: start, downbeat: start }, tail: { offset: tailBar, downbeat: tailBar } };
}
function side(b: Beat | null, extra: Partial<RemixSide> = {}): RemixSide {
  return { beat: b, headSilence: 0.3, introSec: 4, outroSec: 2, audibleSec: 200, ...extra };
}
const isDownbeat = (t: number, bpm: number, start: number) => {
  const bar = (60 / bpm) * 4;
  const off = (((t - start) % bar) + bar) % bar;
  return Math.min(off, bar - off) < 1e-6;
};

test("同じテンポなら、4 小節を、小節の頭どうしで重ねる", () => {
  const from = side(beat(128, 0.4, 200.3));
  const to = side(beat(128, 0.35, 180));
  const plan = planRemix(from, to);
  assert.ok(plan);
  assert.equal(plan.kind, "blend");
  assert.equal(plan.bars, 4);
  assert.ok(Math.abs(plan.seconds - 4 * 4 * (60 / 128)) < 1e-9);
  assert.ok(isDownbeat(plan.fromAt, 128, 0.4), `前の曲の位置 ${plan.fromAt}`);
  assert.ok(isDownbeat(plan.toAt, 128, 0.35), `次の曲の位置 ${plan.toAt}`);
  assert.ok(plan.fromAt + plan.seconds >= 0.3 + 200 - 0.05, "前の曲の鳴り終わりより前には、重ね終えない");
  assert.ok(plan.fromAt + plan.seconds < 0.3 + 200 + (60 / 128) * 4, "鳴り終わりの後、1 小節以内に重ね終える");
  assert.ok(plan.toAt >= 0.3 - 0.03, "次の曲は、鳴り始めより前からは流さない");
});

test("テンポが少しだけ違うなら、拍のずれが 35 ミリ秒以内の短い長さだけ重ねる", () => {
  const plan = planRemix(side(beat(128, 0.4, 200.3)), side(beat(129.5, 0.35, 180)));
  assert.ok(plan);
  assert.equal(plan.kind, "blend");
  assert.equal(plan.bars, 1);
});

test("倍のテンポ（64 と 128）は、同じテンポとして重ねる", () => {
  assert.equal(tempoMultiple(128, 64), 2);
  assert.equal(tempoMultiple(70, 140), 0.5);
  assert.equal(tempoMultiple(120, 123), 1);
  const plan = planRemix(side(beat(128, 0.4, 200.3)), side(beat(64, 0.35, 180)));
  assert.equal(plan?.kind, "blend");
});

test("テンポが遠いなら、すっと終わる曲は、鳴り終わった所で、次の曲のしっかり鳴り始める小節の頭へ切り替える", () => {
  const from = side(beat(128, 0.4, 200.3), { outroSec: 0.6 });
  const to = side(beat(100, 0.35, 180), { introSec: 8 });
  const plan = planRemix(from, to);
  assert.ok(plan);
  assert.equal(plan.kind, "cut");
  assert.equal(plan.seconds, CUT_SECONDS);
  assert.ok(Math.abs(plan.fromAt - 200.3) < 1e-9, `${plan.fromAt}`);
  assert.ok(isDownbeat(plan.toAt, 100, 0.35));
  assert.ok(plan.toAt >= 0.3 + 8 - 0.03 && plan.toAt < 0.3 + 8 + 2.4, "次の曲は、しっかり鳴り始める小節の頭から");
});

test("テンポが遠く、余韻の長い曲は、短く切り替えない（重ねて消すオートミックスに任せる）", () => {
  assert.equal(planRemix(side(beat(128, 0.4, 200.3), { outroSec: 6 }), side(beat(100, 0.35, 180))), null);
});

test("次の曲のイントロが長すぎるときは、イントロを飛ばさずに始まりから", () => {
  const plan = planRemix(side(beat(128, 0.4, 200.3), { outroSec: 0.6 }), side(beat(100, 0.35, 180), { introSec: 40 }));
  assert.equal(plan?.kind, "cut");
  assert.ok(plan.toAt < 0.3 + 2.4);
});

test("拍がはっきりしない曲や、拍の分からない曲は、拍を読んでつながない（オートミックスに任せる）", () => {
  assert.equal(planRemix(side(beat(128, 0.4, 200.3, 0.1)), side(beat(128, 0.35, 180))), null);
  assert.equal(planRemix(side(beat(128, 0.4, 200.3)), side(null)), null);
});

test("前の曲の終わりを長く飛ばしてしまうなら、つながない", () => {
  const plan = planRemix(side(beat(128, 0.4, 200.3), { outroSec: 40 }), side(beat(100, 0.35, 180)));
  assert.equal(plan, null);
});
