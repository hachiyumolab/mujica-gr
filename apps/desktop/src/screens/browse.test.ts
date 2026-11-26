// ライブラリの組み直し（検索・アルバム・アーティスト・最近追加）のテスト。実行: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  albumTrackOrder,
  artistAlbums,
  artistTracks,
  discSections,
  foldForSearch,
  groupArtists,
  hasGuestArtists,
  makeTrackSearch,
  parseAlbumSort,
  parseTimestamp,
  recentAlbumGroups,
  searchAlbums,
  searchArtists,
  searchTerms,
  sortAlbums,
} from "./browse.ts";
import { UNSET, groupAlbums, type Album, type Track } from "./libraryData.ts";

const track = (id: string, patch: Partial<Track> = {}): Track => ({
  id,
  title: `曲${id}`,
  artist: "A",
  albumArtist: "A",
  album: "X",
  genre: "",
  durationSec: 60,
  missing: false,
  hasCover: false,
  sourcePath: `${id}.flac`,
  format: "Flac",
  year: null,
  trackNo: null,
  discNo: null,
  addedAt: "",
  bitrateKbps: null,
  sampleRateHz: null,
  fileSize: null,
  ...patch,
});

const album = (key: string, patch: Partial<Album> = {}): Album => ({
  key,
  title: key,
  artist: "A",
  trackIds: [],
  coverTrackId: null,
  year: null,
  addedAt: "",
  durationSec: 0,
  ...patch,
});

// ===== 検索 =====

test("検索の文字そろえ：全角・半角、大文字・小文字、カタカナ・ひらがなを同じにする", () => {
  assert.equal(foldForSearch("ＡＢＣ"), "abc");
  assert.equal(foldForSearch("ﾋﾀﾞﾏﾘ"), "ひだまり");
  assert.equal(foldForSearch("ヒダマリ"), "ひだまり");
  assert.equal(foldForSearch("Blue Wave"), "blue wave");
});

test("検索語：空白（全角も）で区切り、空の語は捨てる", () => {
  assert.deepEqual(searchTerms("  夏　 波 "), ["夏", "波"]);
  assert.deepEqual(searchTerms("   "), []);
});

test("曲の検索：すべての語を含む曲だけ。語の順番は問わない", () => {
  const tracks = [
    track("1", { title: "夕暮れの駅", artist: "青い波" }),
    track("2", { title: "午後の散歩", artist: "青い波" }),
    track("3", { title: "夕暮れ", artist: "灰色の猫" }),
  ];
  const search = makeTrackSearch(tracks);
  assert.deepEqual(search("青い波 夕暮れ").map((t) => t.id), ["1"]);
  assert.deepEqual(search("夕暮れ 青い波").map((t) => t.id), ["1"]);
  assert.deepEqual(search("ユウグレ").map((t) => t.id), []); // 読みでは探さない（タグの文字で探す）
  assert.deepEqual(search("").map((t) => t.id), []);
});

test("曲の検索：曲名で当たった曲を先に、アーティストやアルバムで当たった曲を後に", () => {
  const tracks = [
    track("1", { title: "朝", album: "夏の日" }),
    track("2", { title: "夏の朝" }),
    track("3", { title: "夜", artist: "夏子" }),
  ];
  assert.deepEqual(makeTrackSearch(tracks)("夏").map((t) => t.id), ["2", "1", "3"]);
});

test("曲の検索：カタカナとひらがな、全角と半角の違いを気にせず見つかる", () => {
  const search = makeTrackSearch([track("1", { title: "ひだまり" }), track("2", { title: "ＲＡＩＮ" })]);
  assert.deepEqual(search("ヒダマリ").map((t) => t.id), ["1"]);
  assert.deepEqual(search("rain").map((t) => t.id), ["2"]);
});

test("アルバム・アーティストの検索：名前が語で始まるものを先に", () => {
  const albums = [album("k1", { title: "深い青" }), album("k2", { title: "青い波" }), album("k3", { title: "赤" })];
  assert.deepEqual(searchAlbums(albums, "青").map((a) => a.key), ["k2", "k1"]);
  const artists = groupArtists([album("a", { artist: "深い青" }), album("b", { artist: "青い波" })]);
  assert.deepEqual(searchArtists(artists, "青").map((a) => a.name), ["青い波", "深い青"]);
  assert.deepEqual(searchArtists(artists, " "), []);
});

test("アルバムの検索：アルバムアーティストでも当たる", () => {
  const albums = [album("k1", { title: "夏", artist: "青い波" })];
  assert.deepEqual(searchAlbums(albums, "青い").map((a) => a.key), ["k1"]);
});

// ===== アルバム =====

test("アルバムのまとめ：年は一番新しい年、追加日は一番新しい日、長さは合計", () => {
  const albums = groupAlbums([
    track("1", { year: 2019, addedAt: "2026-01-02 00:00:00", durationSec: 100 }),
    track("2", { year: 2021, addedAt: "2026-03-01 00:00:00", durationSec: 50 }),
    track("3", { year: null, addedAt: "", durationSec: 10 }),
  ]);
  assert.equal(albums.length, 1);
  assert.equal(albums[0].year, 2021);
  assert.equal(albums[0].addedAt, "2026-03-01 00:00:00");
  assert.equal(albums[0].durationSec, 160);
});

test("アルバムの並べ替え：アーティスト順（同じアーティストはタイトル順）、（不明）は最後", () => {
  const albums = [
    album("1", { artist: "B", title: "y" }),
    album("2", { artist: UNSET.artist, title: "a" }),
    album("3", { artist: "A", title: "z" }),
    album("4", { artist: "B", title: "x" }),
  ];
  assert.deepEqual(sortAlbums(albums, "artist").map((a) => a.key), ["3", "4", "1", "2"]);
  // 元の配列は変えない
  assert.deepEqual(albums.map((a) => a.key), ["1", "2", "3", "4"]);
});

test("アルバムの並べ替え：タイトル順（数字は数として比べる）、（不明）は最後", () => {
  const albums = [album("1", { title: "曲10" }), album("2", { title: UNSET.album }), album("3", { title: "曲2" })];
  assert.deepEqual(sortAlbums(albums, "title").map((a) => a.key), ["3", "1", "2"]);
});

test("アルバムの並べ替え：追加した日の新しい順。日時が無いものは最後", () => {
  const albums = [
    album("old", { addedAt: "2025-01-01 00:00:00" }),
    album("none", { addedAt: "" }),
    album("new", { addedAt: "2026-05-01 12:00:00" }),
  ];
  assert.deepEqual(sortAlbums(albums, "recent").map((a) => a.key), ["new", "old", "none"]);
});

test("アルバムの並べ替え：年の新しい順。年が無いものは最後", () => {
  const albums = [album("a", { year: 2001 }), album("b", { year: null }), album("c", { year: 2020 })];
  assert.deepEqual(sortAlbums(albums, "year").map((a) => a.key), ["c", "a", "b"]);
});

test("アルバムの並べ替え：保存した値が知らないものなら、アーティスト順", () => {
  assert.equal(parseAlbumSort("year"), "year");
  assert.equal(parseAlbumSort("nope"), "artist");
  assert.equal(parseAlbumSort(null), "artist");
});

test("収録順：ディスク → 曲番号 → 元の並び。番号の無い曲は後ろ", () => {
  const tracks = [
    track("d2t1", { discNo: 2, trackNo: 1 }),
    track("none", {}),
    track("d1t2", { discNo: 1, trackNo: 2 }),
    track("t1", { trackNo: 1 }), // ディスク番号が無ければ 1 枚目
  ];
  assert.deepEqual(albumTrackOrder(tracks).map((t) => t.id), ["t1", "d1t2", "none", "d2t1"]);
});

test("収録順：番号がどれにも無ければ、元の並びのまま", () => {
  const tracks = [track("b"), track("a"), track("c")];
  assert.deepEqual(albumTrackOrder(tracks).map((t) => t.id), ["b", "a", "c"]);
});

test("ディスクの見出し：2 枚以上のときだけ、ディスクごとに分ける", () => {
  const two = albumTrackOrder([track("1", { discNo: 1, trackNo: 1 }), track("2", { discNo: 2, trackNo: 1 }), track("3", { discNo: 2, trackNo: 2 })]);
  assert.deepEqual(
    discSections(two).map((s) => [s.disc, s.tracks.map((t) => t.id)]),
    [
      [1, ["1"]],
      [2, ["2", "3"]],
    ],
  );
  assert.deepEqual(discSections([track("1", { discNo: 1 }), track("2")]), []);
});

test("客演の印：アルバムアーティストと違うアーティストの曲があるか", () => {
  assert.equal(hasGuestArtists([track("1"), track("2")]), false);
  assert.equal(hasGuestArtists([track("1"), track("2", { artist: "B" })]), true);
});

// ===== アーティスト =====

test("アーティスト：アルバムアーティストでまとめ、名前の順。（不明）は最後", () => {
  const albums = [
    album("x", { artist: "B", trackIds: ["1", "2"] }),
    album("y", { artist: UNSET.artist, trackIds: ["3"] }),
    album("z", { artist: "A", trackIds: ["4"] }),
    album("w", { artist: "B", trackIds: ["5"] }),
  ];
  const artists = groupArtists(albums);
  assert.deepEqual(artists.map((a) => a.name), ["A", "B", UNSET.artist]);
  assert.equal(artists[1].trackCount, 3);
});

test("アーティスト：アルバムは新しい年から。ジャケットは新しいアルバムのものを使う", () => {
  const albums = [
    album("old", { artist: "A", year: 2001, coverTrackId: "c-old" }),
    album("new", { artist: "A", year: 2020, coverTrackId: "c-new" }),
    album("none", { artist: "A", year: null }),
  ];
  const [artist] = groupArtists(albums);
  assert.deepEqual(artist.albumKeys, ["new", "old", "none"]);
  assert.equal(artist.coverTrackId, "c-new");
  assert.deepEqual(artistAlbums(albums, "A").map((a) => a.key), ["new", "old", "none"]);
});

test("アーティストの曲：アルバムアーティストか曲のアーティストが同じ曲を、アルバムの新しい順 → 収録順で", () => {
  const tracks = [
    track("old-2", { album: "Old", year: 2001, trackNo: 2 }),
    track("new-1", { album: "New", year: 2020, trackNo: 1 }),
    track("old-1", { album: "Old", year: 2001, trackNo: 1 }),
    track("guest", { album: "Mix", albumArtist: "V.A.", artist: "A", year: 2010 }),
    track("other", { album: "Else", albumArtist: "B", artist: "B" }),
  ];
  const albums = groupAlbums(tracks);
  assert.deepEqual(artistTracks(tracks, albums, "A").map((t) => t.id), ["new-1", "guest", "old-1", "old-2"]);
});

// ===== 最近追加 =====

test("日時：サーバーの「YYYY-MM-DD HH:MM:SS」は UTC として読む。ISO 形式も読める。読めなければ null", () => {
  assert.equal(parseTimestamp("2026-11-24 09:30:00"), Date.UTC(2026, 10, 24, 9, 30, 0));
  assert.equal(parseTimestamp("2026-11-24T09:30:00Z"), Date.UTC(2026, 10, 24, 9, 30, 0));
  assert.equal(parseTimestamp(""), null);
  assert.equal(parseTimestamp("いつか"), null);
});

test("最近追加：新しい順に、7 日・30 日・それより前に分ける。空の期間と日時の無いアルバムは出さない", () => {
  const now = Date.UTC(2026, 10, 26, 0, 0, 0);
  const albums = [
    album("3d", { addedAt: "2026-11-23 00:00:00" }),
    album("20d", { addedAt: "2026-11-06 00:00:00" }),
    album("1d", { addedAt: "2026-11-25 00:00:00" }),
    album("none", { addedAt: "" }),
  ];
  const groups = recentAlbumGroups(albums, now);
  assert.deepEqual(
    groups.map((g) => [g.label, g.albums.map((a) => a.key)]),
    [
      ["この 7 日間", ["1d", "3d"]],
      ["この 30 日間", ["20d"]],
    ],
  );
});

test("最近追加：日時の分かるアルバムが無ければ、何も出さない", () => {
  assert.deepEqual(recentAlbumGroups([album("a")], Date.now()), []);
});

test("アーティストの曲の数：画面に出す曲と同じ数え方（客演の曲も入れ、同じ曲は二度数えない）", () => {
  const tracks = [
    track("1", { album: "X", year: 2020 }),
    track("2", { album: "Mix", albumArtist: "V.A.", artist: "A" }),
    track("3", { album: "Mix", albumArtist: "V.A.", artist: "B" }),
  ];
  const albums = groupAlbums(tracks);
  const artists = groupArtists(albums, tracks);
  const a = artists.find((x) => x.name === "A");
  assert.equal(a?.trackCount, artistTracks(tracks, albums, "A").length);
  assert.equal(a?.trackCount, 2);
  assert.equal(artists.find((x) => x.name === "V.A.")?.trackCount, 2);
});
