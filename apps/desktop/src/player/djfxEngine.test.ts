import { test } from "node:test";
import assert from "node:assert/strict";
import { FxEngine, type FxTimeline } from "./djfxEngine";

const RATE = 8000;
const BLOCK = 128;

// 1 秒あたり 220 回の、大きさ amp の正弦波（デッキの入力）
const tone = (amp: number) => (frame: number) => amp * Math.sin(2 * Math.PI * 220 * frame / RATE);
const silent = () => 0;

/** from・to の入力を与えて、seconds 秒ぶん鳴らし、左の出力を返す */
function play(engine: FxEngine, seconds: number, deck0: (f: number) => number, deck1: (f: number) => number, start = 0,
  each?: (frame: number) => void): Float32Array {
  const length = Math.round(seconds * RATE);
  const out = new Float32Array(length);
  const right = new Float32Array(BLOCK);
  for (let f = 0; f < length; f += BLOCK) {
    each?.(start + f);
    const a = new Float32Array(BLOCK), b = new Float32Array(BLOCK);
    for (let i = 0; i < BLOCK; i += 1) { a[i] = deck0(start + f + i); b[i] = deck1(start + f + i); }
    const left = new Float32Array(BLOCK);
    engine.process(start + f, [[a, a], [b, b]], left, right);
    out.set(left.subarray(0, Math.min(BLOCK, length - f)), f);
  }
  return out;
}

const peak = (data: Float32Array, from = 0, to = data.length) => {
  let max = 0;
  for (let i = from; i < to; i += 1) max = Math.max(max, Math.abs(data[i]));
  return max;
};

const timeline = (patch: Partial<FxTimeline>): FxTimeline => ({
  technique: "echoOut", beat: 0.5, beatLocked: false, fxStart: -0.5, fromExit: 0.06, toEntry: 0.3, toFade: 0.1,
  end: 3, spin: 0, echoDelay: 0.25, level: 1, entrance: 0, ...patch,
});

test("技が無いときは、2 つのデッキに音量を掛けて足すだけ", () => {
  const engine = new FxEngine(RATE);
  engine.command({ type: "volume", deck: 0, value: 0.5 }, 0);
  engine.command({ type: "volume", deck: 1, value: 0.25 }, 0);
  const out = play(engine, 0.5, tone(0.4), tone(0.4));
  // なめらかに当てたあと：0.4 × (0.5 + 0.25) = 0.3
  assert.ok(Math.abs(peak(out, RATE * 0.3) - 0.3) < 0.01, `${peak(out, RATE * 0.3)}`);
});

test("大きすぎる音は、守りの線（0.97）を超えない", () => {
  const engine = new FxEngine(RATE);
  engine.command({ type: "volume", deck: 0, value: 1 }, 0);
  engine.command({ type: "volume", deck: 1, value: 1 }, 0);
  const out = play(engine, 0.5, tone(0.9), tone(0.9));
  assert.ok(peak(out) <= 0.9701, `${peak(out)}`);
});

test("エコーアウト：切り替えたあと前の曲の生の音は消え、こだまだけが残って、やがて消える", () => {
  const engine = new FxEngine(RATE);
  engine.command({ type: "volume", deck: 0, value: 1 }, 0);
  engine.command({ type: "volume", deck: 1, value: 0 }, 0);
  const switchFrame = RATE; // 1 秒目で切り替え
  engine.command({ type: "start", timeline: timeline({ toEntry: 5 }), from: 0, to: 1, switchFrame }, 0);
  const out = play(engine, 6, tone(0.3), silent);
  // 切り替えの 0.5 秒後：前の曲は鳴り続けているが、聞こえるのはこだまだけ（生の音より小さい）
  const echo = peak(out, RATE * 1.5, RATE * 1.6);
  assert.ok(echo > 0.01 && echo < 0.6, `${echo}`);
  // 技が終わったあとは、前の曲は鳴らさない（再生器を止めるまでのすき間に漏れない）
  assert.ok(peak(out, RATE * 5, RATE * 6) < 0.01, `${peak(out, RATE * 5, RATE * 6)}`);
});

test("バックスピン：前の曲の再生器を止めても、録っておいた音を逆に回して鳴らす", () => {
  const engine = new FxEngine(RATE);
  engine.command({ type: "volume", deck: 0, value: 1 }, 0);
  const switchFrame = RATE;
  engine.command({ type: "start", timeline: timeline({ technique: "backspin", fxStart: 0, spin: 0.9, fromExit: 0.9, toEntry: 0.9, toFade: 0.01, end: 1.5 }),
    from: 0, to: 1, switchFrame }, 0);
  // 切り替えの瞬間に、前の曲の入力は無くなる（再生器を止めた）
  const out = play(engine, 9, (f) => (f < switchFrame ? tone(0.3)(f) : 0), silent);
  assert.ok(peak(out, RATE * 1.1, RATE * 1.5) > 0.05, "回しているあいだは鳴る");
  assert.ok(peak(out, RATE * 8.5, RATE * 9) < 0.001, "回し終えて、エコーの残りも消える");
  assert.equal(engine.busy, false);
});

test("途中でやめると、すぐにふつうの鳴り方（2 つのデッキを足すだけ）に戻る", () => {
  const engine = new FxEngine(RATE);
  engine.command({ type: "volume", deck: 0, value: 1 }, 0);
  engine.command({ type: "volume", deck: 1, value: 0 }, 0);
  const switchFrame = RATE;
  engine.command({ type: "start", timeline: timeline({}), from: 0, to: 1, switchFrame }, 0);
  const out = play(engine, 2, tone(0.3), silent, 0, (frame) => {
    if (frame === Math.round(1.2 * RATE / BLOCK) * BLOCK) engine.command({ type: "cancel" }, frame);
  });
  assert.equal(engine.busy, false);
  assert.ok(Math.abs(peak(out, RATE * 1.6, RATE * 2) - 0.3) < 0.02, `${peak(out, RATE * 1.6, RATE * 2)}`);
});

test("次の曲の音が予定より遅れて届いたら、その遅れを知らせる", () => {
  const engine = new FxEngine(RATE);
  engine.command({ type: "volume", deck: 1, value: 1 }, 0);
  const switchFrame = RATE;
  engine.command({ type: "start", timeline: timeline({ toEntry: 0.2 }), from: 0, to: 1, switchFrame }, 0);
  const arrive = switchFrame + Math.round(0.25 * RATE); // 予定（0.2 秒後）より 0.05 秒遅れて届く
  play(engine, 2, silent, (f) => (f >= arrive ? tone(0.3)(f) || 0.01 : 0));
  const report = engine.takeReports().find((r) => r.type === "arrival");
  assert.ok(report && report.type === "arrival" && Math.abs(report.late - 0.05) < 0.01, JSON.stringify(report));
});

test("次の曲が入ってくる側の演出：入った瞬間に「ドン」が鳴り、こもった音が開いていく。演出なしでは付かない", () => {
  const run = (entrance: number) => {
    const engine = new FxEngine(RATE);
    engine.command({ type: "volume", deck: 0, value: 1 }, 0);
    engine.command({ type: "volume", deck: 1, value: 1 }, 0);
    const switchFrame = RATE;
    engine.command({ type: "start", timeline: timeline({ technique: "reverse", fxStart: -0.3, toEntry: 0.1, toFade: 0.01, fromExit: 0.05, end: 2, entrance }),
      from: 0, to: 1, switchFrame }, 0);
    // 次の曲は、予定の時刻から高い音（3000 Hz）が鳴る
    const high = (f: number) => (f >= switchFrame + 0.1 * RATE ? 0.2 * Math.sin(2 * Math.PI * 3000 * f / RATE) : 0);
    return play(engine, 3, silent, high);
  };
  const plain = run(0);
  const entered = run(1);
  const at = (data: Float32Array, from: number, to: number) => peak(data, Math.round(from * RATE), Math.round(to * RATE));
  // 入った直後：演出ありは、低い「ドン」が足されて大きい
  assert.ok(at(entered, 1.12, 1.4) > at(plain, 1.12, 1.4) * 1.5, `${at(entered, 1.12, 1.4)} / ${at(plain, 1.12, 1.4)}`);
  // 3000 Hz の成分だけを測る（「ドン」の低い音やシンバルの雑音に邪魔されない）。入った直後はこもっていて小さく、1 秒たつと開いて同じ大きさになる
  const tone = (data: Float32Array, from: number, to: number) => {
    let c = 0, q = 0;
    const a = Math.round(from * RATE), b = Math.round(to * RATE);
    for (let i = a; i < b; i += 1) { c += data[i] * Math.cos(2 * Math.PI * 3000 * i / RATE); q += data[i] * Math.sin(2 * Math.PI * 3000 * i / RATE); }
    return 2 * Math.hypot(c, q) / (b - a);
  };
  assert.ok(tone(entered, 1.12, 1.22) < tone(plain, 1.12, 1.22) * 0.6, `${tone(entered, 1.12, 1.22)} / ${tone(plain, 1.12, 1.22)}`);
  assert.ok(Math.abs(tone(entered, 2.6, 2.9) - tone(plain, 2.6, 2.9)) < tone(plain, 2.6, 2.9) * 0.15, `${tone(entered, 2.6, 2.9)} / ${tone(plain, 2.6, 2.9)}`);
});

test("手で曲を送ったとき（quick）は、エコーの余韻が、自動のつなぎより早く消える", () => {
  const run = (quick: boolean) => {
    const engine = new FxEngine(RATE);
    engine.command({ type: "volume", deck: 0, value: 1 }, 0);
    engine.command({ type: "volume", deck: 1, value: 0 }, 0);
    const switchFrame = RATE;
    const tl = timeline({ technique: "echoOut", fxStart: -0.5, toEntry: 5, end: 1.5, echoDelay: 0.2, quick });
    engine.command({ type: "start", timeline: tl, from: 0, to: 1, switchFrame }, 0);
    // 前の曲は、切り替えの瞬間まで鳴って、そのあと止まる（再生器を止めた）
    return play(engine, 8, (f) => (f < switchFrame ? tone(0.3)(f) : 0), silent);
  };
  const energy = (data: Float32Array, from: number, to: number) => {
    let sum = 0;
    for (let i = Math.round(from * RATE); i < Math.round(to * RATE); i += 1) sum += data[i] * data[i];
    return sum;
  };
  const normal = run(false);
  const quick = run(true);
  // 切り替えから 2〜4 秒後のこだま：quick は、ずっと小さい
  assert.ok(energy(quick, 3, 5) < energy(normal, 3, 5) * 0.2, `${energy(quick, 3, 5)} / ${energy(normal, 3, 5)}`);
});
