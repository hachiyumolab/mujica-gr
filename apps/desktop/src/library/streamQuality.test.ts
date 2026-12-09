import assert from "node:assert/strict";
import test from "node:test";
import { audioUrl } from "../screens/libraryData.ts";
import { loadAudioProfile } from "../player/audioProfile.ts";
import { effectSource, isSavingStream } from "./savingStream.ts";

test("小さくした音声の URL だけを、節約の再生として見分ける", () => {
  const original = audioUrl("http://h:1/", "a b", "original");
  assert.equal(original, "http://h:1/api/v1/library/tracks/a%20b/audio");
  assert.equal(isSavingStream(original), false);
  for (const quality of ["standard", "saver"] as const) {
    const url = audioUrl("http://h:1", "a", quality);
    assert.equal(url, `http://h:1/api/v1/library/tracks/a/audio?quality=${quality}`);
    assert.equal(isSavingStream(url), true);
  }
  assert.equal(isSavingStream("asset://localhost/song.mp3"), false);
});

test("光の演出の計測は、節約の再生では省容量の音声を、再生とは別の URL で取る", () => {
  for (const quality of ["standard", "saver"] as const) {
    const source = effectSource(audioUrl("http://h:1", "a", quality));
    assert.equal(source, "http://h:1/api/v1/library/tracks/a/audio?quality=saver&for=effects");
    assert.equal(isSavingStream(source), false);
  }
  const original = audioUrl("http://h:1", "a", "original");
  assert.equal(effectSource(original), original);
});

test("通信を節約する再生では、計測のために同じ曲をもう一度取らない", async () => {
  const { fetch, OfflineAudioContext } = globalThis;
  let requests = 0;
  globalThis.fetch = async (input: RequestInfo | URL) => {
    if (String(input).includes("/analysis?")) return new Response(null, { status: 404 }); // 置いてある解析結果（数えない）
    requests += 1;
    return new Response(null, { status: 404 });
  };
  globalThis.OfflineAudioContext = class {} as unknown as typeof globalThis.OfflineAudioContext;
  try {
    const signal = new AbortController().signal;
    assert.equal(await loadAudioProfile(audioUrl("http://h:1", "saving", "standard"), 100, signal), null);
    assert.equal(requests, 0);
    await loadAudioProfile(audioUrl("http://h:1", "full"), 100, signal); // 元の音質では、今までどおり読みにいく
    assert.equal(requests, 1);
  } finally {
    Object.assign(globalThis, { fetch, OfflineAudioContext });
  }
});
