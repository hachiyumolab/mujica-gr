import assert from "node:assert/strict";
import test from "node:test";
import { workerAnalyzer, type AnalysisWorker } from "./analysisClient";
import { measureAudio } from "./audioProfile";

const rate = 8000;
const song = () => [Float32Array.from({ length: rate * 4 }, (_, i) => Math.sin(i * 0.05) * ((i % 4000) < 800 ? 0.5 : 0.1))];

// 本物の代わり。受け取った依頼を計算して返す・壊れる・黙る、を選べる
function fakeWorker(mode: "answer" | "error" | "silent") {
  const target = new EventTarget();
  const log = { terminated: false, posted: 0 };
  const worker: AnalysisWorker = {
    addEventListener: target.addEventListener.bind(target) as AnalysisWorker["addEventListener"],
    removeEventListener: target.removeEventListener.bind(target) as AnalysisWorker["removeEventListener"],
    terminate: () => { log.terminated = true; },
    postMessage: ((message: { id: number; channels: Float32Array[]; sampleRate: number }, transfer: ArrayBuffer[]) => {
      log.posted += 1;
      const received = structuredClone(message, { transfer }); // 本物と同じく、写して引き渡す
      queueMicrotask(() => {
        if (mode === "answer") {
          const data = structuredClone({ id: received.id, profile: measureAudio(received.channels, received.sampleRate) });
          target.dispatchEvent(Object.assign(new Event("message"), { data }));
        } else if (mode === "error") target.dispatchEvent(new Event("error"));
      });
    }) as AnalysisWorker["postMessage"],
  };
  return { worker, log };
}

test("裏の作業員の分析は、画面側で計算したものと同じ。元の音のデータは残る", async () => {
  const { worker, log } = fakeWorker("answer");
  const analyze = workerAnalyzer(() => worker);
  const channels = song();
  assert.deepEqual(await analyze(channels, rate), measureAudio(song(), rate));
  assert.equal(channels[0].length, rate * 4);
  assert.deepEqual(await analyze(channels, rate), measureAudio(song(), rate));
  assert.equal(log.posted, 2);
});

test("作業員が壊れたら画面側で計算し、以後は頼まない", async () => {
  const { worker, log } = fakeWorker("error");
  const analyze = workerAnalyzer(() => worker);
  assert.deepEqual(await analyze(song(), rate), measureAudio(song(), rate));
  assert.ok(log.terminated);
  await analyze(song(), rate);
  assert.equal(log.posted, 1);
});

test("返事がないとき・起動できないときも、分析は返る", async () => {
  const silent = workerAnalyzer(() => fakeWorker("silent").worker, 20);
  assert.deepEqual(await silent(song(), rate), measureAudio(song(), rate));
  const missing = workerAnalyzer(() => { throw new Error("no worker"); });
  assert.deepEqual(await missing(song(), rate), measureAudio(song(), rate));
});
