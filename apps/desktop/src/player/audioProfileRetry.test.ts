import assert from "node:assert/strict";
import test from "node:test";
import { loadAudioProfile, onProfileRetry, profileRetryAt, profileSettled, retryProfilesNow } from "./audioProfile.ts";

// fetch と OfflineAudioContext を差し替えて、テストのあとで元に戻す
async function withAudio(
  respond: () => Promise<Response>,
  decode: () => Promise<AudioBuffer>,
  body: (requests: () => number) => Promise<void>,
) {
  const { fetch, OfflineAudioContext } = globalThis;
  let requests = 0;
  globalThis.fetch = async () => {
    requests += 1;
    return respond();
  };
  globalThis.OfflineAudioContext = class {
    decodeAudioData() {
      return decode();
    }
  } as unknown as typeof globalThis.OfflineAudioContext;
  try {
    await body(() => requests);
  } finally {
    Object.assign(globalThis, { fetch, OfflineAudioContext });
  }
}

const signal = new AbortController().signal;
const noDecode = () => Promise.reject(new Error("読めない形式"));

test("通信が途中で切れた曲は諦めず、待ち時間のあとに読み直す", async () => {
  const src = "http://h:1/api/v1/library/tracks/cut/audio";
  await withAudio(() => Promise.reject(new TypeError("network error")), noDecode, async (requests) => {
    assert.equal(await loadAudioProfile(src, 100, signal), null);
    assert.equal(requests(), 1);
    // 解析できない曲としては覚えず、少し先の時刻に読み直す
    assert.equal(profileSettled(src), false);
    const at = profileRetryAt(src);
    assert.ok(at > Date.now() && Number.isFinite(at));
    // 待ち時間の途中では、通信しない
    assert.equal(await loadAudioProfile(src, 100, signal), null);
    assert.equal(requests(), 1);
  });
});

test("サーバーの不調（5xx）も、読み直しの対象にする", async () => {
  const src = "http://h:1/api/v1/library/tracks/busy/audio";
  await withAudio(async () => new Response(null, { status: 503 }), noDecode, async () => {
    assert.equal(await loadAudioProfile(src, 100, signal), null);
    assert.equal(profileSettled(src), false);
    assert.ok(Number.isFinite(profileRetryAt(src)));
  });
});

test("読み直しても変わらない曲（読めない形式）は、二度と読みにいかない", async () => {
  const src = "http://h:1/api/v1/library/tracks/broken/audio";
  await withAudio(async () => new Response(new Uint8Array([1, 2, 3])), noDecode, async (requests) => {
    assert.equal(await loadAudioProfile(src, 100, signal), null);
    assert.equal(profileSettled(src), true);
    assert.equal(profileRetryAt(src), Infinity);
    assert.equal(await loadAudioProfile(src, 100, signal), null);
    assert.equal(requests(), 1);
  });
});

test("頼んだ人が取り消したときは、失敗として数えない", async () => {
  const src = "http://h:1/api/v1/library/tracks/cancel/audio";
  const controller = new AbortController();
  controller.abort();
  await withAudio(() => Promise.reject(new DOMException("aborted", "AbortError")), noDecode, async () => {
    assert.equal(await loadAudioProfile(src, 100, controller.signal), null);
    assert.equal(profileRetryAt(src), 0);
  });
});

test("通信が戻ったら、待ち時間を待たずに読み直しを知らせる", async () => {
  const src = "http://h:1/api/v1/library/tracks/online/audio";
  await withAudio(() => Promise.reject(new TypeError("network error")), noDecode, async () => {
    await loadAudioProfile(src, 100, signal);
    assert.ok(profileRetryAt(src) > Date.now());
    let notified = 0;
    const stop = onProfileRetry(() => { notified += 1; });
    retryProfilesNow(); // 画面では、通信が戻った（online）ときに呼ばれる
    stop();
    assert.equal(notified, 1);
    assert.equal(profileRetryAt(src), 0);
  });
});
