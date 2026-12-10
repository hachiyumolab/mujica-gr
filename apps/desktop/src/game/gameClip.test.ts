import { test } from "node:test";
import assert from "node:assert/strict";
import { findIntroStart, prepareClip } from "./gameClip";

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

test("イントロの開始位置：出だしの無音を飛ばす。分からなければ先頭。飛ばしても制限時間ぶんは残す", async () => {
  const silent = (headSilence: number) => async () => ({ headSilence });
  assert.equal(await findIntroStart("a", 200, 15, silent(3)), 2.95);
  assert.equal(await findIntroStart("a", 200, 15, silent(0)), 0);
  assert.equal(await findIntroStart("a", 200, 15, async () => null), 0);
  assert.equal(await findIntroStart("a", 200, 15, async () => { throw new Error("読めない"); }), 0);
  assert.equal(await findIntroStart("a", 200, 15, () => new Promise<never>(() => {}), 10), 0); // 返ってこなければ、待たずに先頭
  assert.equal(await findIntroStart("a", 20, 15, silent(18)), 5);
});
