import { test } from "node:test";
import assert from "node:assert/strict";
import { MIN_ARTIST_SONGS, artistEntries, type ArtistSourceTrack } from "./artistPicker";

const compare = (a: string, b: string) => a.localeCompare(b, "ja");
let serial = 0;
const track = (artists: string[], album: string, art: string | null, heardAt?: number): ArtistSourceTrack =>
  ({ artists, album, art, heardAt, title: `song ${(serial += 1)}`, durationSec: 200 });

const tracks = [
  track(["B"], "b1", "b1.jpg"),
  track(["B"], "b1", "b1.jpg", 100),
  track(["B"], "b2", "b2.jpg"),
  track(["A"], "a1", null),
  track(["A", "C"], "ac", "ac.jpg", 300),
  track(["D"], "d1", null),
];

test("曲数順：曲数が多い順、同じなら名前順", () => {
  assert.deepEqual(artistEntries(tracks, "count", "", compare, 1).map((e) => [e.name, e.count]), [["B", 3], ["A", 2], ["C", 1], ["D", 1]]);
});

test("名前順", () => {
  assert.deepEqual(artistEntries(tracks, "name", "", compare, 1).map((e) => e.name), ["A", "B", "C", "D"]);
});

test("最近聴いた順：聴いた時刻が新しい順。聴いていないアーティストは、そのあとに曲数順", () => {
  assert.deepEqual(artistEntries(tracks, "recent", "", compare, 1).map((e) => [e.name, e.heardAt]), [["A", 300], ["C", 300], ["B", 100], ["D", null]]);
});

test("代表のジャケットは、ジャケットのあるアルバムのうち、曲がいちばん多いもの", () => {
  const byName = new Map(artistEntries(tracks, "count", "", compare, 1).map((e) => [e.name, e.art]));
  assert.equal(byName.get("B"), "b1.jpg");
  assert.equal(byName.get("A"), "ac.jpg"); // ジャケットの無いアルバムは選ばない
  assert.equal(byName.get("D"), null);
});

test("重ねるジャケットは、違うアルバムのものを曲が多い順に最大 3 枚", () => {
  const list = [
    track(["X"], "a", "a.jpg"), track(["X"], "b", "b.jpg"), track(["X"], "b", "b.jpg"),
    track(["X"], "c", "c.jpg"), track(["X"], "d", "d.jpg"), track(["X"], "e", null),
  ];
  const [entry] = artistEntries(list, "count", "", compare, 1);
  assert.deepEqual(entry.arts, ["b.jpg", "a.jpg", "c.jpg"]);
  assert.equal(entry.art, "b.jpg");
  assert.deepEqual(artistEntries([track(["Y"], "z", null)], "count", "", compare, 1)[0].arts, []);
});

test("検索：全角・半角や大文字・小文字を区別しない", () => {
  const list = [track(["ＡＢＣ"], "x", null), track(["xyz"], "y", null)];
  assert.deepEqual(artistEntries(list, "count", "abc", compare, 1).map((e) => e.name), ["ＡＢＣ"]);
  assert.deepEqual(artistEntries(list, "count", "XY", compare, 1).map((e) => e.name), ["xyz"]);
});

test("曲数が 5 曲に届かないアーティストは、一覧に出さない。検索したときは、挑戦できない行として出す", () => {
  const songs = (name: string, count: number) => Array.from({ length: count }, () => track([name], name, null));
  const library = [...songs("Five", MIN_ARTIST_SONGS), ...songs("Four", MIN_ARTIST_SONGS - 1)];
  assert.deepEqual(artistEntries(library, "count", "", compare).map((e) => [e.name, e.playable]), [["Five", true]]);
  assert.deepEqual(artistEntries(library, "count", "f", compare).map((e) => [e.name, e.count, e.playable]), [["Five", 5, true], ["Four", 4, false]]);
});

test("曲数は、実際に出題できる数：同じ曲の別バージョンは 1 曲、短すぎる曲と題名の無い曲は数えない", () => {
  const base = { artists: ["X"], album: "x", art: null, durationSec: 200 };
  const library = [
    { ...base, title: "Song" },
    { ...base, title: "Song (Remastered)" },
    { ...base, title: "Short", durationSec: 10 },
    { ...base, title: "" },
    { ...base, title: "Other" },
  ];
  assert.equal(artistEntries(library, "count", "", compare, 1)[0].count, 2);
});
