import assert from "node:assert/strict";
import test from "node:test";
import {
  discoveryTracks,
  emptyProfile,
  heardDelta,
  playCounts,
  homeDiscovery,
  listenThreshold,
  mixDiscovery,
  rankedListens,
  rediscoverTracks,
  rotateCurrent,
  type Listen,
  type TrackMemory,
} from "../listening/listeningData";

function track(id: string, fields: Partial<TrackMemory> = {}): TrackMemory {
  return { id, title: id, artist: "アーティスト", album: "アルバム", ...fields };
}

function listen(id: string, item: TrackMemory, date: Date, counted = true): Listen {
  return { id, scope: "demo", track: item, startedAt: date.getTime(), counted };
}

test("切り替えると古い選曲の順番と期間を保持し、長期リストはそのまま残る", () => {
  const original = emptyProfile();
  original.currentSince = 100;
  original.lists["personal-current"] = [track("2"), track("1")];
  original.lists["personal-favorites"] = [track("3")];

  const next = rotateCurrent(original, 200, "past");
  assert.deepEqual(next.past, [{ id: "past", startedAt: 100, endedAt: 200, tracks: original.lists["personal-current"] }]);
  assert.deepEqual(next.lists["personal-current"], []);
  assert.deepEqual(next.lists["personal-favorites"], [track("3")]);
  assert.equal(next.currentSince, null);
  assert.equal(rotateCurrent(next, 300, "empty"), next);
});

test("短い試聴だけの曲は未再生と区別し、曲IDが変わっても同じ音源として扱う", () => {
  const listens = [listen("1", track("端末", { contentHash: "同一" }), new Date(), false)];
  const tracks = [track("サーバー", { contentHash: "同一" }), track("新曲")];
  assert.deepEqual(homeDiscovery(tracks, listens)?.tracks.map((item) => item.id), ["新曲"]);
  assert.equal(homeDiscovery(tracks.slice(0, 1), listens)?.title, "まだじっくり聴いていない曲");
});

test("全曲を試聴しても、試聴だけの曲をホームとミックスに出す", () => {
  const now = new Date(2026, 5, 5);
  const base = track("いつもの曲");
  const other = track("短く聴いた曲");
  const listens = [listen("1", base, now, false), listen("2", other, now, false)];
  assert.equal(homeDiscovery([base, other], listens)?.title, "まだじっくり聴いていない曲");
  const options = discoveryTracks([base], [base, other], listens, []);
  assert.deepEqual(mixDiscovery([base], options).queue, [base, other]);
  assert.match(options[0].reason, /試聴/);
});

test("全曲を最近聴いていても、回数が少なく最後に聴いた日が古い曲を選ぶ", () => {
  const now = new Date(2026, 5, 5);
  const first = new Date(2026, 5, 2);
  const base = track("定番", { contentHash: "base" });
  const alias = track("定番の別ID", { contentHash: "base" });
  const morePlayed = track("２回聴いた曲");
  const newer = track("今日聴いた曲");
  const older = track("先に聴いた曲");
  const listens = [
    listen("1", base, first), listen("2", morePlayed, first), listen("3", morePlayed, now),
    listen("4", newer, now), listen("5", older, first), listen("6", older, first, false),
  ];
  const tracks = [base, morePlayed, newer, older];
  const home = homeDiscovery(tracks, listens, now.getTime());
  assert.equal(home?.title, "もう一度聴いてみる曲");
  assert.equal(home?.tracks.at(-1)?.id, morePlayed.id);
  assert.deepEqual(discoveryTracks([base], [...tracks, alias], listens, [], now.getTime()).map(({ track: item }) => item.id),
    [older.id, newer.id, morePlayed.id]);
  assert.deepEqual(discoveryTracks([base], [alias], listens, [], now.getTime()), []);
  assert.equal(homeDiscovery([], listens, now.getTime()), null);
});

test("前に集計された曲を短く聴き直すと、最後の再生が更新される", () => {
  const old = new Date(2026, 0, 1);
  const now = new Date(2026, 5, 5);
  const returned = track("昨日試聴し直した曲");
  const forgotten = track("長く聴いていない曲");
  const listens = [listen("1", returned, old), listen("2", forgotten, old), listen("3", returned, now, false)];
  const home = homeDiscovery([returned, forgotten], listens, now.getTime());
  assert.equal(home?.title, "久しぶりに聴く曲");
  assert.deepEqual(home?.tracks, [forgotten]);
});

test("実際に聴いた分だけ加算し、短曲の集計基準は半分になる", () => {
  assert.equal(heardDelta(1, 1.5, 0.5, 1), 0.5);
  assert.equal(heardDelta(1, 45, 0.5, 1), 0);
  assert.equal(heardDelta(45, 1, 0.5, 1), 0);
  assert.equal(listenThreshold(14), 7);
  assert.equal(listenThreshold(180), 30);
  assert.equal(listenThreshold(Infinity), 30);
});

test("集計は現地時刻の期間を使い、集計対象の再生だけを曲・アーティスト・アルバムにまとめる", () => {
  const today = new Date(2026, 5, 5);
  const song = track("1");
  const migrated = track("新しいID", { contentHash: "hash" });
  const listens = [
    listen("1", { ...song, contentHash: "hash" }, new Date(2026, 5, 1)),
    listen("2", migrated, new Date(2026, 5, 2)),
    listen("3", song, new Date(2026, 4, 31)),
    listen("4", song, today, false),
    listen("5", song, new Date(2025, 11, 31)),
    listen("6", song, new Date(2027, 0, 1)),
  ];
  assert.deepEqual(rankedListens(listens, "month", "track", today).map(({ count }) => count), [2]);
  assert.equal(rankedListens(listens, "year", "artist", today)[0].count, 3);
  assert.equal(rankedListens(listens, "all", "album", today)[0].count, 5);
});

test("候補は同じアルバムを優先し、いつもの曲順を残して最大4曲に1曲を混ぜる", () => {
  const base = Array.from({ length: 8 }, (_, i) => track(String(i)));
  const candidates = [
    track("別", { album: "別アルバム", artist: "別人" }),
    track("同じアルバム"),
    track("同じ人", { album: "別アルバム" }),
    ...base,
  ];
  const picked = discoveryTracks(base, candidates, [], []);
  assert.deepEqual(picked.map(({ track: item }) => item.id), ["同じアルバム", "同じ人", "別"]);
  const { queue, added } = mixDiscovery(base, picked);
  assert.deepEqual(queue.map((item) => item.id), ["0", "1", "2", "3", "同じアルバム", "4", "5", "6", "7", "同じ人"]);
  assert.equal(added.length, 2);
  assert.equal(mixDiscovery(base.slice(0, 1), picked).added.length, 1);
  assert.deepEqual(mixDiscovery(base, []).queue, base);
});

test("久しぶりに聴く曲には、最近試聴した曲や昔一度だけ聴いた曲を含めない", () => {
  const old = new Date(2025, 1, 1);
  const now = new Date(2025, 6, 1);
  const listens = [
    listen("1", track("昔の定番"), old), listen("2", track("昔の定番"), old),
    listen("3", track("最近試聴"), old), listen("4", track("最近試聴"), old),
    listen("5", track("最近試聴"), now, false), listen("6", track("一度だけ"), old),
  ];
  assert.deepEqual(rediscoverTracks(listens, now.getTime()).map(({ track: item }) => item.id), ["昔の定番"]);
});

test("再生回数：ちゃんと聴いた回だけを、曲ごとに数える（同じ中身の曲は 1 曲として数える）", () => {
  const track = (id: string, contentHash?: string) => ({ id, ...(contentHash ? { contentHash } : {}), title: id, artist: "", album: "" });
  const listen = (t: ReturnType<typeof track>, counted: boolean) => ({ id: Math.random().toString(), scope: "s", track: t, startedAt: 0, counted });
  const counts = playCounts([
    listen(track("a", "h1"), true),
    listen(track("b", "h1"), true), // 端末とサーバーで ID が違っても、中身が同じなら同じ曲
    listen(track("c"), true),
    listen(track("c"), false), // 途中でやめた回は数えない
  ]);
  assert.equal(counts.get("hash:h1"), 2);
  assert.equal(counts.get("id:c"), 1);
});
