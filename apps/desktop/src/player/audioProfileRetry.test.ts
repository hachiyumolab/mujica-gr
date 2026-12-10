import assert from "node:assert/strict";
import test from "node:test";
import { loadAudioProfile, measureAudio, onProfileRetry, profileRetryAt, profileSettled, retryProfilesNow, setAnalyzer, type AudioProfile } from "./audioProfile.ts";
import { decodeProfile, encodeProfile, localTrackIdOf } from "./profileStore.ts";

// fetch と OfflineAudioContext を差し替えて、テストのあとで元に戻す。
// 数えるのは音声の読み込みだけ。解析結果の置き場所（…/analysis）は、stored が答え、置いた中身は stores に残る
type Analysis = { stored?: () => Promise<Response>; storedFor?: (url: string) => Response | null; stores?: string[] };
async function withAudio(
  respond: () => Promise<Response>,
  decode: () => Promise<AudioBuffer>,
  body: (requests: () => number) => Promise<void>,
  analysis: Analysis = {},
) {
  const { fetch, OfflineAudioContext } = globalThis;
  let requests = 0;
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).includes("/analysis?")) {
      if (init?.method === "PUT") {
        analysis.stores?.push(String(init.body));
        return new Response(null, { status: 204 });
      }
      const own = analysis.storedFor?.(String(input));
      if (own) return own;
      return analysis.stored ? analysis.stored() : new Response(null, { status: 404 });
    }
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

// 小さな解析結果の見本
const sample = (): AudioProfile => ({
  levelDb: -14, peak: 0.9, headDb: -30, tailDb: -40, headSilence: 0.1, tailSilence: 0.2, introSec: 1, outroSec: 2, audibleSec: 100,
  beat: { bpm: 128, confidence: 0.8, head: { offset: 0.1, downbeat: 0.5 }, tail: { offset: 0.2, downbeat: 0.6 } },
  motion: {
    stepSeconds: 0.125, level: Float32Array.from([0, 0.5, 1]), bass: Float32Array.from([0.1, 0.2, 0.3]),
    spectrum: new Uint8Array(3 * 32).fill(7), drive: 0.4, impacts: [{ time: 30, strength: 0.7 }],
  },
});

test("解析結果は書き出して読み戻すと、同じ中身になる", () => {
  const profile = sample();
  assert.deepEqual(decodeProfile(encodeProfile(profile)), profile);
  // 拍がはっきりしない曲（null）も読める
  assert.deepEqual(decodeProfile(encodeProfile({ ...profile, beat: null })), { ...profile, beat: null });
});

test("形が合わない解析結果は使わない", () => {
  const good = JSON.parse(encodeProfile(sample()));
  for (const broken of [
    "not json",
    "null",
    JSON.stringify({ ...good, levelDb: "loud" }),
    JSON.stringify({ ...good, beat: { bpm: 120 } }),
    JSON.stringify({ ...good, motion: { ...good.motion, level: "@@@" } }),
    JSON.stringify({ ...good, motion: { ...good.motion, bass: good.motion.spectrum } }), // 長さが合わない
    JSON.stringify({ ...good, motion: { ...good.motion, stepSeconds: 0 } }),
  ]) {
    assert.equal(decodeProfile(broken), null, broken.slice(0, 60));
  }
});

test("サーバーに解析結果があれば、曲を読まずにそれを使う", async () => {
  const src = "http://h:1/api/v1/library/tracks/stored/audio";
  const stored = async () => new Response(encodeProfile(sample()));
  await withAudio(() => Promise.reject(new Error("読まないはず")), noDecode, async (requests) => {
    assert.deepEqual(await loadAudioProfile(src, 100, signal), sample());
    assert.equal(requests(), 0);
  }, { stored });
});

test("サーバーに無い曲は解析し、元の音質から測った結果だけをサーバーに置く", async () => {
  const stores: string[] = [];
  const channel = new Float32Array(48000).fill(0.5);
  const decoded = async () => ({ duration: 1, numberOfChannels: 1, sampleRate: 48000, getChannelData: () => channel }) as unknown as AudioBuffer;
  setAnalyzer(async () => sample());
  try {
    await withAudio(async () => new Response(new Uint8Array([1, 2, 3])), decoded, async (requests) => {
      // 元の音質
      assert.deepEqual(await loadAudioProfile("http://h:1/api/v1/library/tracks/fresh/audio", 100, signal), sample());
      assert.equal(requests(), 1);
      await new Promise((resolve) => setTimeout(resolve, 0)); // 置く処理は、結果を返したあとで走る
      assert.equal(stores.length, 1);
      assert.deepEqual(decodeProfile(stores[0]), sample());
      // 光の演出のために小さくした音声から測った結果は、置かない
      await loadAudioProfile("http://h:1/api/v1/library/tracks/small/audio?quality=saver&for=effects", 100, signal);
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.equal(stores.length, 1);
    }, { stores });
  } finally {
    setAnalyzer(async (channels, sampleRate) => measureAudio(channels, sampleRate));
  }
});

test("通信を節約する再生でも、サーバーに置いてある解析結果は使える（曲は読まない）", async () => {
  const src = "http://h:1/api/v1/library/tracks/saving/audio?quality=saver";
  await withAudio(() => Promise.reject(new Error("読まないはず")), noDecode, async (requests) => {
    assert.deepEqual(await loadAudioProfile(src, 100, signal), sample());
    assert.equal(requests(), 0);
  }, { stored: async () => new Response(encodeProfile(sample())) });
});

test("通信を節約する再生で、解析結果がまだ無い曲は、曲を読んで解析しない", async () => {
  const src = "http://h:1/api/v1/library/tracks/saving-none/audio?quality=standard";
  await withAudio(() => Promise.reject(new Error("読まないはず")), noDecode, async (requests) => {
    assert.equal(await loadAudioProfile(src, 100, signal), null);
    assert.equal(requests(), 0);
  });
});

test("解析結果の読み込みは、曲をまるごと読む重い解析の順番待ちに並ばない", async () => {
  let release: (response: Response) => void = () => {};
  const slow = new Promise<Response>((resolve) => (release = resolve));
  const heavy = "http://h:1/api/v1/library/tracks/heavy/audio"; // 解析結果が無いので、曲を読みに行く（ここで止まる）
  const quick = "http://h:1/api/v1/library/tracks/quick/audio"; // 解析結果が置いてある
  await withAudio(
    () => slow,
    noDecode,
    async (requests) => {
      const first = loadAudioProfile(heavy, 100, signal);
      await new Promise((resolve) => setTimeout(resolve, 10));
      assert.equal(requests(), 1, "重い解析が曲を読んでいる最中");
      // 止まっている間でも、置いてある解析結果はすぐ受け取れる
      assert.deepEqual(await loadAudioProfile(quick, 100, signal), sample());
      release(new Response(new Uint8Array([1])));
      await first;
    },
    { stored: undefined, storedFor: (url) => (url.includes("/quick/") ? new Response(encodeProfile(sample())) : null) },
  );
});

test("端末に保存した曲のファイルから、曲 ID を取り出す", () => {
  assert.equal(localTrackIdOf("asset://localhost/%2Fdata%2Foffline%2Fabc-12_3.flac"), "abc-12_3");
  assert.equal(localTrackIdOf("http://asset.localhost/C%3A%5Cdata%5Coffline%5Cx9.m4a"), "x9");
  // 曲のファイルではないもの・変な名前は取り出さない
  assert.equal(localTrackIdOf("http://h:1/api/v1/library/tracks/a/audio"), null);
  assert.equal(localTrackIdOf("asset://localhost/%2Fdata%2Foffline%2Fa%20b.mp3"), null);
  assert.equal(localTrackIdOf("asset://localhost/%2Fdata%2Foffline%2F.mp3"), null);
});

test("相乗りした人がいれば、最初に頼んだ人が取り消しても、読み込みを止めない", async () => {
  const src = "http://h:1/api/v1/library/tracks/shared/audio";
  const { fetch } = globalThis;
  // 解析結果の置き場所は、少し待ってから返す。読み込みの合図が取り消されたら、そこで失敗する（本物の fetch と同じ）
  globalThis.fetch = (_input: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((resolve, reject) => {
      if (init?.signal?.aborted) return reject(new DOMException("aborted", "AbortError"));
      const timer = setTimeout(() => resolve(new Response(encodeProfile(sample()))), 20);
      init?.signal?.addEventListener("abort", () => {
        clearTimeout(timer);
        reject(new DOMException("aborted", "AbortError"));
      });
    });
  try {
    const first = new AbortController();
    const second = new AbortController();
    const a = loadAudioProfile(src, 100, first.signal);
    const b = loadAudioProfile(src, 100, second.signal); // 走っている読み込みに相乗りする
    first.abort(); // 先に頼んだ人だけが取り消す（曲を送ったときの、先読みの取り消し）
    assert.equal(await a, null);
    assert.deepEqual(await b, sample());
  } finally {
    globalThis.fetch = fetch;
  }
});
