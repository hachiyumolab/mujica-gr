import assert from "node:assert/strict";
import test from "node:test";
import type { Album, Track } from "./libraryData";
import { albumKeyOf, albumOfTheDay, newestAlbums, pushRecent, recentAlbums, todayKey } from "./homeData";

// テスト用の曲（必要な項目だけ変えて使う）
function track(id: string, over: Partial<Track> = {}): Track {
  return {
    id,
    title: id,
    artist: "A",
    albumArtist: "A",
    album: "X",
    genre: "",
    durationSec: 100,
    missing: false,
    hasCover: true,
    sourcePath: `${id}.mp3`,
    format: "Mp3",
    addedAt: "",
    ...over,
  };
}
function album(key: string, trackIds: string[], coverTrackId: string | null = trackIds[0]): Album {
  return { key, title: key, artist: "A", trackIds, coverTrackId };
}

test("最近聴いた曲：新しい曲を先頭に足し、同じ曲は先頭へ移す", () => {
  assert.deepEqual(pushRecent(["b", "a"], "c"), ["c", "b", "a"]);
  assert.deepEqual(pushRecent(["b", "a"], "a"), ["a", "b"]);
});

test("最近聴いた曲：先頭の曲をもう一度足しても、並びは変わらない", () => {
  const ids = ["b", "a"];
  assert.equal(pushRecent(ids, "b"), ids);
});

test("最近聴いた曲：多すぎるときは古いものから捨てる", () => {
  assert.deepEqual(pushRecent(["c", "b", "a"], "d", 3), ["d", "c", "b"]);
});

test("最近聴いたアルバム：聴いた順で、同じアルバムは 1 つにまとめる", () => {
  const tracks = [track("1", { album: "P" }), track("2", { album: "P" }), track("3", { album: "Q" })];
  const albums = [album(albumKeyOf(tracks[0]), ["1", "2"]), album(albumKeyOf(tracks[2]), ["3"])];
  const out = recentAlbums(albums, tracks, ["3", "2", "1"], 10);
  assert.deepEqual(out.map((a) => a.trackIds), [["3"], ["1", "2"]]);
});

test("最近聴いたアルバム：ライブラリに無い曲は飛ばし、数の上限を守る", () => {
  const tracks = [track("1", { album: "P" }), track("2", { album: "Q" })];
  const albums = [album(albumKeyOf(tracks[0]), ["1"]), album(albumKeyOf(tracks[1]), ["2"])];
  assert.equal(recentAlbums(albums, tracks, ["x", "1", "2"], 10).length, 2);
  assert.equal(recentAlbums(albums, tracks, ["1", "2"], 1).length, 1);
});

test("最近追加したアルバム：登録日時が新しい順。日時が無いものは出さない", () => {
  const tracks = [
    track("1", { addedAt: "2026-11-01 10:00:00" }),
    track("2", { addedAt: "2026-11-26 15:52:13" }),
    track("3", { addedAt: "" }),
  ];
  const albums = [album("old", ["1"]), album("new", ["2"]), album("none", ["3"])];
  assert.deepEqual(newestAlbums(albums, tracks, 10).map((a) => a.key), ["new", "old"]);
});

test("最近追加したアルバム：アルバムの中でいちばん新しい曲の日時で比べる", () => {
  const tracks = [
    track("1", { addedAt: "2026-11-01 10:00:00" }),
    track("2", { addedAt: "2026-11-27 09:00:00" }),
    track("3", { addedAt: "2026-11-20 09:00:00" }),
  ];
  const albums = [album("a", ["1", "2"]), album("b", ["3"])];
  assert.deepEqual(newestAlbums(albums, tracks, 10).map((a) => a.key), ["a", "b"]);
});

test("きょうの 1 枚：同じ日は同じアルバム、アルバムが無ければ null", () => {
  const albums = Array.from({ length: 20 }, (_, i) => album(`k${i}`, [`t${i}`]));
  assert.equal(albumOfTheDay(albums, "2026-11-27")?.key, albumOfTheDay(albums, "2026-11-27")?.key);
  assert.equal(albumOfTheDay([], "2026-11-27"), null);
});

test("きょうの 1 枚：日が変わると、たいてい別のアルバムになる", () => {
  const albums = Array.from({ length: 50 }, (_, i) => album(`k${i}`, [`t${i}`]));
  const picks = new Set(["2026-11-27", "2026-11-28", "2026-11-29", "2026-11-30", "2026-12-01"].map((d) => albumOfTheDay(albums, d)?.key));
  assert.ok(picks.size >= 3);
});

test("きょうの 1 枚：ジャケットのあるアルバムから選ぶ", () => {
  const albums = [album("none1", ["a"], null), album("cover", ["b"], "b"), album("none2", ["c"], null)];
  for (const d of ["2026-01-01", "2026-02-02", "2026-03-03", "2026-04-04"]) {
    assert.equal(albumOfTheDay(albums, d)?.key, "cover");
  }
});

test("今日の日付：年-月-日の形で、月と日は 2 桁にそろえる", () => {
  assert.equal(todayKey(new Date(2026, 0, 5)), "2026-01-05");
  assert.equal(todayKey(new Date(2026, 10, 27)), "2026-11-27");
});
