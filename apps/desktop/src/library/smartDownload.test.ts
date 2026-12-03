import assert from "node:assert/strict";
import test from "node:test";
import { estimateBytesPerSong, planEviction, planPrefetch, sizeText, type SavedEntry } from "./smartDownload";

const DAY = 24 * 60 * 60 * 1000;
const now = Date.UTC(2026, 11, 3);
const sec = (ms: number) => Math.floor(ms / 1000);

test("先に保存：これから流れる 3 曲のうち、まだ保存していない曲だけ（同じ曲は 1 回）", () => {
  assert.deepEqual(planPrefetch(["a", "b", "c", "d"], new Set(["b"])), ["a", "c"]);
  assert.deepEqual(planPrefetch(["a", null, "a", "d"], new Set()), ["a"]); // サーバーに無い曲（null）は飛ばす
  assert.deepEqual(planPrefetch([], new Set()), []);
});

test("消す：自分で保存した曲と、守る曲は消さない", () => {
  const entries: SavedEntry[] = [
    { id: "mine", origin: "manual", savedAt: sec(now - 100 * DAY), bytes: 9e6 },
    { id: "queued", origin: "smart", savedAt: sec(now - 100 * DAY), bytes: 9e6 },
    { id: "old", origin: "smart", savedAt: sec(now - 100 * DAY), bytes: 9e6 },
  ];
  const removed = planEviction({ entries, lastListenAt: () => undefined, protectedIds: new Set(["queued"]), now, capBytes: 10e9 });
  assert.deepEqual(removed, ["old"]);
});

test("消す：30 日のあいだ一度も聴いていない曲は消し、最近聴いた曲は残す", () => {
  const entries: SavedEntry[] = [
    { id: "heard", origin: "smart", savedAt: sec(now - 60 * DAY), bytes: 1 },
    { id: "unheard", origin: "smart", savedAt: sec(now - 31 * DAY), bytes: 1 },
    { id: "fresh", origin: "smart", savedAt: sec(now - 5 * DAY), bytes: 1 },
  ];
  const lastListenAt = (id: string) => (id === "heard" ? now - 2 * DAY : undefined);
  assert.deepEqual(planEviction({ entries, lastListenAt, protectedIds: new Set(), now, capBytes: 10e9 }), ["unheard"]);
});

test("消す：容量の上限を超えたら、最後に聴いた時刻が古い順に、上限に収まるまで", () => {
  const entries: SavedEntry[] = [
    { id: "a", origin: "smart", savedAt: sec(now - 1 * DAY), bytes: 400 },
    { id: "b", origin: "smart", savedAt: sec(now - 1 * DAY), bytes: 400 },
    { id: "c", origin: "smart", savedAt: sec(now - 1 * DAY), bytes: 400 },
    { id: "m", origin: "manual", savedAt: sec(now - 1 * DAY), bytes: 5000 }, // 自分で保存した曲は数えない
  ];
  const heard: Record<string, number> = { a: now - 3000, b: now - 1000, c: now - 2000 };
  const removed = planEviction({ entries, lastListenAt: (id) => heard[id], protectedIds: new Set(), now, capBytes: 800 });
  assert.deepEqual(removed, ["a"]); // 1200 → 800 に収めるには、いちばん古く聴いた a だけ
  // a を守ると、残りから古い順（c → b）に消して、400 まで減らす
  assert.deepEqual(planEviction({ entries, lastListenAt: (id) => heard[id], protectedIds: new Set(["a"]), now, capBytes: 500 }), ["b", "c"]);
});

test("大きさの目安：4 分の曲で、元の音質 約 9.6 MB・標準 約 4.8 MB・省容量 約 2.9 MB", () => {
  assert.equal(estimateBytesPerSong("original"), 9_600_000);
  assert.equal(estimateBytesPerSong("standard"), 4_800_000);
  assert.equal(estimateBytesPerSong("saver"), 2_880_000);
});

test("大きさの見せ方：目安なので丸め、容量の上限と同じく 1 GB = 1000 MB で数える", () => {
  assert.equal(sizeText(960_000_000), "960 MB");
  assert.equal(sizeText(457_800_000), "460 MB");
  assert.equal(sizeText(4_600_000), "4.6 MB");
  assert.equal(sizeText(13_700_000), "14 MB");
  assert.equal(sizeText(1_234_000_000), "1.2 GB");
  assert.equal(sizeText(512), "1 KB");
});
