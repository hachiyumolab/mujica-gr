import { test } from "node:test";
import assert from "node:assert/strict";
import { findIntroStart, isServerUnreachable, nearSilentHead, prepareClip, startClip, type Clip } from "./gameClip";
import { measureAudio } from "../player/audioProfile";

// ブラウザの <audio> の代わり。「もう鳴っている」状態を作れる。playing の合図は出さない
class PlayingAudio {
  preload = "";
  volume = 1;
  src = "";
  paused = false;
  ended = false;
  readyState = 4;
  currentTime = 0;
  addEventListener() {}
  removeEventListener() {}
  removeAttribute() {}
  load() {}
  pause() { this.paused = true; }
  play() { return Promise.resolve(); }
}

test("すでに鳴っている問題の音は、合図が来なくても『鳴り始めた』とみなす", async () => {
  const globals = globalThis as { Audio?: unknown; window?: unknown };
  const before = { Audio: globals.Audio, window: globals.window };
  globals.Audio = PlayingAudio;
  globals.window = { setTimeout: () => 0, clearTimeout: () => {} };
  try {
    const clip = prepareClip("track", 0, 1);
    assert.equal(await clip.start(), true);
    clip.dispose();
    assert.equal(await clip.start(), false); // 片付けたあとは鳴らさない
  } finally {
    globals.Audio = before.Audio;
    globals.window = before.window;
  }
});

test("流し始めても鳴り出さないまま時間が過ぎたら、待ち続けずに失敗にする", async () => {
  // play() が成功も失敗もせず、playing の合図も来ない（読み込んだデータが捨てられたとき）
  class SilentAudio extends PlayingAudio {
    paused = true;
    play() { return new Promise<void>(() => {}); }
  }
  const globals = globalThis as { Audio?: unknown; window?: unknown };
  const before = { Audio: globals.Audio, window: globals.window };
  const timers: (() => void)[] = [];
  globals.Audio = SilentAudio;
  globals.window = { setTimeout: (fn: () => void) => timers.push(fn), clearTimeout: () => {} };
  try {
    const clip = prepareClip("track", 0, 1);
    const started = clip.start();
    for (const fire of timers) fire(); // 時間切れを起こす
    assert.equal(await started, false);
    clip.dispose();
  } finally {
    globals.Audio = before.Audio;
    globals.window = before.window;
  }
});

test("イントロの開始位置：出だしの無音を飛ばす。分からなければ先頭。飛ばしても制限時間ぶんは残す", async () => {
  // 1 秒刻みで、headSilence 秒だけ無音の解析結果
  const silent = (seconds: number) => async () => ({ levelDb: -12, motion: { stepSeconds: 0.5, level: [...Array(seconds * 2).fill(0), 0.5] } });
  assert.equal(await findIntroStart("a", 200, 15, silent(3)), 2.95);
  assert.equal(await findIntroStart("a", 200, 15, silent(0)), 0);
  assert.equal(await findIntroStart("a", 200, 15, async () => null), 0);
  assert.equal(await findIntroStart("a", 200, 15, async () => { throw new Error("読めない"); }), 0);
  assert.equal(await findIntroStart("a", 200, 15, () => new Promise<never>(() => {}), 10), 0); // 返ってこなければ、待たずに先頭
  assert.equal(await findIntroStart("a", 20, 15, silent(18)), 5);
});

// 区間ごとの大きさ（dBFS）を指定して音を作り、実際の解析にかける
function analyzed(parts: [seconds: number, db: number | null][]) {
  const rate = 8000;
  const samples = new Float32Array(parts.reduce((sum, [sec]) => sum + sec, 0) * rate);
  let at = 0;
  for (const [sec, db] of parts) {
    const amplitude = db === null ? 0 : Math.SQRT2 * 10 ** (db / 20);
    for (let i = 0; i < sec * rate; i += 1, at += 1) samples[at] = amplitude * Math.sin((2 * Math.PI * 440 * i) / rate);
  }
  return measureAudio([samples], rate)!;
}

test("完全な無音の出だしは飛ばす。静かに伸びる前奏は、大きな曲でも飛ばさない", () => {
  assert.equal(nearSilentHead(analyzed([[5, null], [10, -12]])), 5);
  // −55 dBFS の一定の前奏：曲のつなぎ用の判定は無音扱いにするが、ゲームでは音として残す
  const quiet = analyzed([[6, -55], [20, -10]]);
  assert.ok(quiet.headSilence >= 5, `AutoMix 用は ${quiet.headSilence} 秒`);
  assert.equal(nearSilentHead(quiet), 0);
  assert.equal(nearSilentHead(analyzed([[3, null], [6, -55], [20, -10]])), 3);
});

test("サーバーにつながらないかの判定：応答が無いときと中継の 502〜504 だけ。端末の中の曲は含めない", async () => {
  const reply = (status: number) => (async () => ({ status })) as unknown as typeof fetch;
  const down = (async () => { throw new TypeError("failed"); }) as unknown as typeof fetch;
  const url = "http://server.test/api/v1/library/tracks/1/audio";
  assert.equal(await isServerUnreachable(url, down), true);
  assert.equal(await isServerUnreachable(url, reply(503)), true);
  assert.equal(await isServerUnreachable(url, reply(404)), false);
  assert.equal(await isServerUnreachable(url, reply(200)), false);
  assert.equal(await isServerUnreachable("blob:http://app/1", down), false);
  assert.equal(await isServerUnreachable("http://asset.localhost/song.flac", down), false);
});

test("問題の音：1 度失敗しても読み直して鳴れば続ける。鳴らなければ原因を返す", async () => {
  const clip = (ok: boolean): Clip => ({ ready: Promise.resolve(ok), start: async () => ok, stop() {}, dispose() {} });
  assert.equal(await startClip(clip(false), () => clip(true), async () => true), "playing");
  assert.equal(await startClip(clip(false), () => clip(false), async () => true), "offline");
  assert.equal(await startClip(clip(false), () => clip(false), async () => false), "unplayable");
});
