// ライブラリの曲の変換と、再生 URL のテスト。実行: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  keepAddedElsewhere,
  toTrack,
  audioUrl,
  playlistTracks,
  fetchAllTracks,
  appendTrackId,
  appendTrackIds,
  withoutTrackIds,
  rangeIds,
  withoutTrackId,
  moveTrackId,
  moveTrackIdTo,
  playlistNameError,
  uniquePlaylistName,
  moveBefore,
  sortByOrder,
  groupAlbums,
  pickCovers,
  MAX_STACKED_COVERS,
  coverAt,
  coverUrl,
  suggestFolder,
  sortTracks,
  groupArtists,
  artistNames,
  artistNamesOf,
  artistPageTracks,
  formatArtists,
  groupGenres,
  nextSort,
} from "./libraryData.ts";
import type { ApiTrack } from "../qiDrive/client.ts";
import type { Track } from "./libraryData.ts";

const track = (id: string): Track => ({
  id,
  title: `曲${id}`,
  artist: "",
  albumArtist: "",
  album: "",
  genre: "",
  durationSec: 1,
  missing: false,
  hasCover: false,
  sourcePath: `${id}.flac`,
  format: "Flac",
});

// 全 total 件を持つ架空のライブラリから、offset と limit どおりに切り出すページ取得。
function fakeLibrary(total: number) {
  const calls: Array<[number, number]> = [];
  const fetchPage = async (offset: number, limit: number) => {
    calls.push([offset, limit]);
    const items = Array.from({ length: Math.max(0, Math.min(limit, total - offset)) }, (_, i) => ({
      ...full,
      id: String(offset + i),
    }));
    return { items, total };
  };
  return { fetchPage, calls };
}

test("ページング：総数に達するまで、続きの位置から読む", async () => {
  const { fetchPage, calls } = fakeLibrary(5);
  const result = await fetchAllTracks(fetchPage, 2);
  assert.equal(result?.items.length, 5);
  assert.deepEqual(result?.items.map((t) => t.id), ["0", "1", "2", "3", "4"]);
  assert.deepEqual(calls, [[0, 2], [2, 2], [4, 2]]);
});

test("ページング：曲が無いときは 1 回だけ読んで終わる", async () => {
  const { fetchPage, calls } = fakeLibrary(0);
  const result = await fetchAllTracks(fetchPage, 500);
  assert.deepEqual(result, { items: [], total: 0 });
  assert.equal(calls.length, 1);
});

test("ページング：空のページが来たら、総数が多くても止まる", async () => {
  let calls = 0;
  const fetchPage = async () => {
    calls += 1;
    return calls === 1 ? { items: [{ ...full, id: "a" }], total: 10 } : { items: [], total: 10 };
  };
  const result = await fetchAllTracks(fetchPage, 1);
  assert.equal(result?.items.length, 1);
  assert.equal(calls, 2);
});

test("ページング：ページごとに、そこまでの曲を通知する", async () => {
  const { fetchPage } = fakeLibrary(5);
  const sizes: number[] = [];
  const result = await fetchAllTracks(fetchPage, 2, () => false, (loaded) => {
    sizes.push(loaded.items.length);
  });
  assert.deepEqual(sizes, [2, 4, 5]);
  assert.equal(result?.items.length, 5);
});

test("ページング：途中で取り消されたら null を返す", async () => {
  const { fetchPage } = fakeLibrary(5);
  let cancelled = false;
  const result = await fetchAllTracks(fetchPage, 2, () => {
    const stop = cancelled;
    cancelled = true;
    return stop;
  });
  assert.equal(result, null);
});

test("並び替え：上下に 1 つ動かす。端や無い曲は null", () => {
  assert.deepEqual(moveTrackId(["1", "2", "3"], "2", -1), ["2", "1", "3"]);
  assert.deepEqual(moveTrackId(["1", "2", "3"], "2", 1), ["1", "3", "2"]);
  assert.equal(moveTrackId(["1", "2", "3"], "1", -1), null);
  assert.equal(moveTrackId(["1", "2", "3"], "3", 1), null);
  assert.equal(moveTrackId(["1", "2"], "9", 1), null);
});

test("プレイリスト名：空や 200 文字超は理由を返し、正しければ null", () => {
  assert.equal(playlistNameError("  "), "名前を入力してください");
  assert.equal(playlistNameError("a".repeat(200)), null);
  assert.equal(playlistNameError("a".repeat(201)), "名前は 200 文字以内にしてください");
  assert.equal(playlistNameError(" 朝 "), null);
});

test("プレイリストの編集：末尾に足すが、入っている曲は足さない（null）", () => {
  assert.deepEqual(appendTrackId(["1", "2"], "3"), ["1", "2", "3"]);
  assert.equal(appendTrackId(["1", "2"], "2"), null);
});

test("プレイリストの編集：曲を外す。入っていなければ null", () => {
  assert.deepEqual(withoutTrackId(["1", "2", "3"], "2"), ["1", "3"]);
  assert.equal(withoutTrackId(["1"], "9"), null);
});

test("プレイリスト：並び順どおりに取り出し、読み込んでいない id は飛ばす", () => {
  const all = [track("1"), track("2"), track("3")];
  assert.deepEqual(
    playlistTracks(all, ["3", "9", "1"]).map((t) => t.id),
    ["3", "1"],
  );
  assert.deepEqual(playlistTracks(all, []), []);
});

const full: ApiTrack = {
  id: "7",
  source_path: "音楽/夏/海.flac",
  title: "海",
  artist: "青い波",
  album: "夏",
  genre: "ポップス",
  duration_ms: 214_600,
  format: "Flac",
};

test("曲の変換：タグの値をそのまま使い、長さは秒に丸める", () => {
  assert.deepEqual(toTrack(full), {
    id: "7",
    title: "海",
    artist: "青い波",
    albumArtist: "青い波",
    album: "夏",
    genre: "ポップス",
    durationSec: 215,
    missing: false,
    hasCover: false,
    sourcePath: "音楽/夏/海.flac",
    format: "Flac",
    addedAt: "",
  });
});

test("曲の変換：登録日時を引き継ぐ（無ければ空文字）", () => {
  assert.equal(toTrack({ ...full, added_at: "2026-11-26 15:52:13" }).addedAt, "2026-11-26 15:52:13");
  assert.equal(toTrack(full).addedAt, "");
});

test("曲の変換：参照切れの印を引き継ぐ", () => {
  assert.equal(toTrack({ ...full, source_missing: true }).missing, true);
});

test("曲の変換：タグがない項目は表示用の文言にする（ファイル名では代用しない）", () => {
  const bare = toTrack({ ...full, title: null, artist: null, album: "  ", genre: null });
  assert.equal(bare.title, "（タイトル未設定）");
  assert.equal(bare.artist, "（不明）");
  assert.equal(bare.album, "（不明）");
  assert.equal(bare.genre, "");
});

test("曲の変換：長さが負や欠けていても 0 秒以上にする", () => {
  assert.equal(toTrack({ ...full, duration_ms: -5 }).durationSec, 0);
});

test("ジャケット：曲の変換でジャケットの有無を引き継ぐ", () => {
  assert.equal(toTrack({ ...full, has_cover: true }).hasCover, true);
  assert.equal(toTrack(full).hasCover, false);
});

test("ジャケット：ジャケットの URL は曲 ID をエスケープして作る", () => {
  assert.equal(coverUrl("http://h:1/", "a b"), "http://h:1/api/v1/library/tracks/a%20b/cover?size=480");
  const versioned = coverUrl("http://h:1", "a", "0f1e", 160);
  assert.equal(versioned, "http://h:1/api/v1/library/tracks/a/cover?size=160&v=0f1e");
  assert.equal(coverAt(versioned, 960), "http://h:1/api/v1/library/tracks/a/cover?size=960&v=0f1e");
  assert.equal(coverAt("blob:abc", 160), "blob:abc"); // サーバーのジャケット以外は変えない
});

test("アルバム：アーティストとアルバムの組でまとめ、初めて出た順にする", () => {
  const tracks: Track[] = [
    { ...track("1"), albumArtist: "A", album: "X" },
    { ...track("2"), albumArtist: "B", album: "Y", hasCover: true },
    { ...track("3"), albumArtist: "A", album: "X", hasCover: true },
  ];
  const albums = groupAlbums(tracks);
  assert.deepEqual(albums.map((a) => [a.title, a.artist]), [["X", "A"], ["Y", "B"]]);
  assert.deepEqual(albums[0].trackIds, ["1", "3"]);
  // ジャケットは、持つ曲のうち先頭の曲
  assert.equal(albums[0].coverTrackId, "3");
  assert.equal(albums[1].coverTrackId, "2");
});

test("アルバム：ジャケットが無ければ coverTrackId は null", () => {
  const albums = groupAlbums([{ ...track("1"), albumArtist: "A", album: "X" }]);
  assert.equal(albums[0].coverTrackId, null);
});

test("アルバム：ジャケットの種類ごとに 1 曲ずつ集める（同じ指紋は 1 種類。指紋の無い曲はまとめて 1 種類）", () => {
  const album = (id: string, coverHash?: string, hasCover = true): Track =>
    ({ ...track(id), albumArtist: "A", album: "X", hasCover, ...(coverHash ? { coverHash } : {}) });
  const [many] = groupAlbums([album("1", "aa"), album("2", "aa"), album("3", "bb"), album("4", undefined, false), album("5", "cc"), album("6", "bb")]);
  assert.deepEqual(many.coverTrackIds, ["1", "3", "5"]);
  assert.equal(many.coverTrackId, "1");
  // 古いサーバー（指紋なし）は見分けられないので、1 種類として扱い、今までどおり 1 枚で見せる
  const [old] = groupAlbums([album("1"), album("2"), album("3")]);
  assert.deepEqual(old.coverTrackIds, ["1"]);
  const [none] = groupAlbums([album("1", undefined, false)]);
  assert.deepEqual(none.coverTrackIds, []);
});

test("toTrack：ジャケットの指紋は、ジャケットがあるときだけ持つ", () => {
  assert.equal(toTrack({ ...full, has_cover: true, cover_hash: "0123456789abcdef" }).coverHash, "0123456789abcdef");
  assert.equal(toTrack({ ...full, has_cover: false, cover_hash: "0123456789abcdef" }).coverHash, undefined);
  assert.equal(toTrack({ ...full, has_cover: true }).coverHash, undefined);
});

test("重ねるジャケット：種が同じなら同じ選び方、種を変えると選び直す。枚数は最大 5 枚で、重複しない", () => {
  const ids = Array.from({ length: 19 }, (_, i) => `c${i}`);
  const first = pickCovers(ids, 42, "アルバム");
  assert.equal(first.length, MAX_STACKED_COVERS);
  assert.equal(new Set(first).size, first.length);
  assert.ok(first.every((id) => ids.includes(id)));
  assert.deepEqual(pickCovers(ids, 42, "アルバム"), first);
  // いろいろな種で選ぶと、表の 1 枚がばらける（いつも同じ絵が表にならない）
  const fronts = new Set(Array.from({ length: 60 }, (_, seed) => pickCovers(ids, seed, "アルバム")[0]));
  assert.ok(fronts.size >= 10, `${fronts.size}`);
  // 同じ種でも、アルバムが違えば選び方が違う
  assert.notDeepEqual(pickCovers(ids, 42, "別のアルバム"), first);
  // 種類が少なければ全部（順番は入れ替わる）。1 種類以下はそのまま
  assert.deepEqual([...pickCovers(["a", "b", "c"], 7, "x")].sort(), ["a", "b", "c"]);
  assert.deepEqual(pickCovers(["a"], 7, "x"), ["a"]);
  assert.deepEqual(pickCovers([], 7, "x"), []);
});

test("再生 URL：接続先の末尾の / を取り除き、曲 ID をエスケープする", () => {
  assert.equal(audioUrl("http://100.1.2.3:3920/", "7"), "http://100.1.2.3:3920/api/v1/library/tracks/7/audio");
  assert.equal(audioUrl(" http://h:1 ", "a/b"), "http://h:1/api/v1/library/tracks/a%2Fb/audio");
});

test("送り先：アルバムの曲が一番多く置かれているフォルダにする", () => {
  assert.equal(suggestFolder(["音楽/夏/a.flac", "音楽/夏/b.flac", "音楽/冬/c.flac"]), "音楽/夏");
  assert.equal(suggestFolder(["x/a.flac", "y/b.flac"]), "x"); // 同数は先に出てきたほう
  assert.equal(suggestFolder(["a.flac"]), ""); // ルートだけならルート
  assert.equal(suggestFolder([]), "");
});

test("アルバム：アーティストが違っても、アルバムアーティストが同じなら同じアルバム", () => {
  const albums = groupAlbums([
    { ...track("1"), albumArtist: "青い波", artist: "客演A", album: "夏" },
    { ...track("2"), albumArtist: "青い波", artist: "客演B", album: "夏" },
  ]);
  assert.equal(albums.length, 1);
  assert.deepEqual(albums[0].trackIds, ["1", "2"]);
});

test("曲の変換：アルバムアーティストが無ければアーティストで代用する", () => {
  assert.equal(toTrack({ ...full, album_artist: null }).albumArtist, "青い波");
  assert.equal(toTrack({ ...full, album_artist: "まとめ" }).albumArtist, "まとめ");
});

test("並べ替え：曲名の昇順・降順。数字は数として比べる", () => {
  const list = [{ ...track("a"), title: "曲10" }, { ...track("b"), title: "曲2" }, { ...track("c"), title: "あさ" }];
  assert.deepEqual(sortTracks(list, { key: "title", dir: "asc" }).map((t) => t.id), ["c", "b", "a"]);
  assert.deepEqual(sortTracks(list, { key: "title", dir: "desc" }).map((t) => t.id), ["a", "b", "c"]);
});

test("並べ替え：時間は長さで比べ、null なら元の並びのまま（元の配列は変えない）", () => {
  const list = [{ ...track("a"), durationSec: 300 }, { ...track("b"), durationSec: 60 }];
  assert.deepEqual(sortTracks(list, { key: "time", dir: "asc" }).map((t) => t.id), ["b", "a"]);
  assert.equal(sortTracks(list, null), list);
  assert.deepEqual(list.map((t) => t.id), ["a", "b"]);
});

test("並べ替え：同じ値どうしはアーティスト → アルバム → 元の並び", () => {
  const list = [
    { ...track("a"), genre: "Jazz", artist: "B" },
    { ...track("b"), genre: "Jazz", artist: "A", album: "y" },
    { ...track("c"), genre: "Jazz", artist: "A", album: "x" },
    { ...track("d"), genre: "Jazz", artist: "A", album: "x" },
  ];
  assert.deepEqual(sortTracks(list, { key: "genre", dir: "asc" }).map((t) => t.id), ["c", "d", "b", "a"]);
});

test("並べ替えの切り替え：昇順 → 降順 → 元の並び、別の列は昇順から", () => {
  assert.deepEqual(nextSort(null, "title"), { key: "title", dir: "asc" });
  assert.deepEqual(nextSort({ key: "title", dir: "asc" }, "title"), { key: "title", dir: "desc" });
  assert.equal(nextSort({ key: "title", dir: "desc" }, "title"), null);
  assert.deepEqual(nextSort({ key: "title", dir: "desc" }, "artist"), { key: "artist", dir: "asc" });
});

test("ドラッグで並べ替え：曲の前や後ろへ動かす", () => {
  const ids = ["a", "b", "c", "d"];
  assert.deepEqual(moveTrackIdTo(ids, "d", "b", false), ["a", "d", "b", "c"]);
  assert.deepEqual(moveTrackIdTo(ids, "a", "c", true), ["b", "c", "a", "d"]);
  assert.deepEqual(moveTrackIdTo(ids, "b", "d", true), ["a", "c", "d", "b"]);
});

test("ドラッグで並べ替え：並びが変わらない・曲が無い・自分自身なら null", () => {
  const ids = ["a", "b", "c"];
  assert.equal(moveTrackIdTo(ids, "a", "b", false), null);
  assert.equal(moveTrackIdTo(ids, "b", "a", true), null);
  assert.equal(moveTrackIdTo(ids, "x", "a", false), null);
  assert.equal(moveTrackIdTo(ids, "a", "x", false), null);
  assert.equal(moveTrackIdTo(ids, "b", "b", true), null);
});

test("まとめて追加：並べた順に末尾へ足し、入っている曲と重複は飛ばす", () => {
  assert.deepEqual(appendTrackIds(["a", "b"], ["c", "a", "d", "c"]), ["a", "b", "c", "d"]);
  assert.equal(appendTrackIds(["a", "b"], ["b", "a"]), null);
  assert.equal(appendTrackIds(["a"], []), null);
});

test("まとめて外す：選んだ曲を外し、1 曲も外れなければ null", () => {
  assert.deepEqual(withoutTrackIds(["a", "b", "c", "d"], ["b", "d", "x"]), ["a", "c"]);
  assert.equal(withoutTrackIds(["a", "b"], ["x"]), null);
});

test("範囲選択：一覧の並びの順で、前後どちら向きでも同じ範囲になる", () => {
  const order = ["a", "b", "c", "d", "e"];
  assert.deepEqual(rangeIds(order, "b", "d"), ["b", "c", "d"]);
  assert.deepEqual(rangeIds(order, "d", "b"), ["b", "c", "d"]);
  assert.deepEqual(rangeIds(order, "c", "c"), ["c"]);
});

test("範囲選択：起点が一覧に無ければ、押した曲だけ", () => {
  assert.deepEqual(rangeIds(["a", "b"], "x", "b"), ["b"]);
  assert.deepEqual(rangeIds(["a", "b"], "a", "x"), []);
});

test("アーティストの一覧：セミコロン区切りの参加者ごとに掲載する", () => {
  const list = [
    { ...track("1"), artist: " A; AC/DC; A ", albumArtist: "Various Artists", album: "同名盤", hasCover: true },
    { ...track("2"), artist: "A", albumArtist: "A", album: "同名盤" },
    { ...track("3"), artist: "B;C" },
    { ...track("4"), artist: "D;　E" },
  ];
  assert.deepEqual(groupArtists(list), [
    { name: "A", trackIds: ["1", "2"], albumCount: 2, coverTrackId: "1" },
    { name: "AC/DC", trackIds: ["1"], albumCount: 1, coverTrackId: "1" },
    { name: "B;C", trackIds: ["3"], albumCount: 1, coverTrackId: null },
    { name: "D;　E", trackIds: ["4"], albumCount: 1, coverTrackId: null },
  ]);
});

test("アルバムアーティストのみ：タグの名義全体でまとめ、未設定の曲は除く", () => {
  const list = [
    toTrack({ ...full, id: "1", artist: "客演A; 客演B", album_artist: " A; B " }),
    toTrack({ ...full, id: "2", artist: "A; B", album_artist: null }),
    toTrack({ ...full, id: "3", artist: "客演C", album_artist: "A; B" }),
  ];
  assert.deepEqual(groupArtists(list, true).map(({ name, trackIds }) => [name, trackIds]), [
    ["A; B", ["1", "3"]],
  ]);
});

test("キャラソン：キャラと声優を分類し、単独で併記された声優は重複させない", () => {
  assert.deepEqual(
    artistNames("声優X; キャラA（CV: 声優X）; キャラB （CV: 声優Y）;"),
    ["声優X", "キャラA（CV: 声優X）", "キャラB（CV: 声優Y）", "声優Y"],
  );
  assert.deepEqual(artistNames("キャラA（CV: 声優X）; AC/DC"), ["キャラA（CV: 声優X）", "声優X", "AC/DC"]);
  assert.deepEqual(artistNames("キャラA(CV: 声優X)"), ["キャラA(CV: 声優X)"]);
  assert.deepEqual(artistNames("アーティスト (Live); A;B"), ["アーティスト (Live)", "A;B"]);
});

test("表示のアーティスト名：「; 」だけを「、」にし、キャラは CV まで出す", () => {
  assert.equal(formatArtists("A; B; キャラA （CV: 声優X）;"), "A、B、キャラA（CV: 声優X）");
  assert.equal(formatArtists("A;B"), "A;B");
});

test("作曲者：一覧には出さず、検索したときだけ出す。ページは歌った曲のあとに作曲した曲", () => {
  const list = [
    { ...track("1"), artist: "歌手A", composer: "作曲者B; 歌手A" },
    { ...track("2"), artist: "歌手C", composer: "歌手A" },
    { ...track("3"), artist: "歌手C" },
  ];
  assert.deepEqual(groupArtists(list).map((g) => g.name).sort(), ["歌手A", "歌手C"]);
  assert.deepEqual(groupArtists(list, false, "作曲").find((g) => g.name === "作曲者B")?.trackIds, ["1"]);
  assert.ok(!groupArtists(list, true, "作曲").some((g) => g.name === "作曲者B"));
  // 歌手A のページ：歌った 1 を先に、作曲しただけの 2 をあとに
  const page = artistPageTracks(list, "歌手A", false);
  assert.deepEqual(page.tracks.map((t) => t.id), ["1", "2"]);
  assert.equal(page.composedFrom, 1);
  // 作曲だけの人のページは、全部が作曲した曲
  assert.deepEqual(artistPageTracks(list, "作曲者B", false), { tracks: [list[0]], composedFrom: 0 });
  // アルバム名義だけのときは、作曲者を入れない
  assert.equal(artistPageTracks(list, "作曲者B", true).tracks.length, 0);
});

test("ジャンルの一覧：曲の多い順、ジャンルの無い曲は最後", () => {
  const list = [
    { ...track("1"), genre: "Jazz" },
    { ...track("2"), genre: "" },
    { ...track("3"), genre: "Pop" },
    { ...track("4"), genre: "Pop" },
    { ...track("5"), genre: "" },
    { ...track("6"), genre: "" },
  ];
  assert.deepEqual(groupGenres(list).map((g) => [g.genre, g.trackIds.length]), [["Pop", 2], ["Jazz", 1], ["", 3]]);
});

test("ジャンルの一覧：タイルの絵は違うアルバムのジャケットから最大 4 つ", () => {
  const list = [1, 2, 3, 4, 5, 6].map((n) => ({ ...track(String(n)), genre: "Pop", hasCover: true, album: n <= 2 ? "same" : `a${n}` }));
  assert.deepEqual(groupGenres(list)[0].coverTrackIds, ["1", "3", "4", "5"]);
});

test("新しいプレイリストの名前：落としたものの名前を使い、空なら「新しいプレイリスト」にする", () => {
  assert.equal(uniquePlaylistName("夏のアルバム", []), "夏のアルバム");
  assert.equal(uniquePlaylistName("  ", []), "新しいプレイリスト");
  assert.equal(uniquePlaylistName("", ["朝のリスト"]), "新しいプレイリスト");
});

test("新しいプレイリストの名前：同じ名前があれば、番号を付けて重ならないようにする", () => {
  assert.equal(uniquePlaylistName("夏", ["夏"]), "夏 2");
  assert.equal(uniquePlaylistName("夏", ["夏", "夏 2"]), "夏 3");
  assert.equal(uniquePlaylistName("夏", ["秋", "夏 2"]), "夏");
});

test("新しいプレイリストの名前：長すぎる名前は、番号を付けても 200 文字に収まる", () => {
  const long = "あ".repeat(300);
  const first = uniquePlaylistName(long, []);
  const second = uniquePlaylistName(long, [first]);
  assert.equal(playlistNameError(first), null);
  assert.equal(playlistNameError(second), null);
});

test("並べ替え：別の項目の前へ動かす", () => {
  assert.deepEqual(moveBefore(["a", "b", "c", "d"], "d", "b", false), ["a", "d", "b", "c"]);
  assert.deepEqual(moveBefore(["a", "b", "c", "d"], "a", "c", false), ["b", "a", "c", "d"]);
});

test("並べ替え：別の項目の後ろへ動かす", () => {
  assert.deepEqual(moveBefore(["a", "b", "c", "d"], "a", "c", true), ["b", "c", "a", "d"]);
  assert.deepEqual(moveBefore(["a", "b", "c", "d"], "b", "d", true), ["a", "c", "d", "b"]);
});

test("並べ替え：動かしても並びが変わらないとき・目印が無いときは null", () => {
  assert.equal(moveBefore(["a", "b", "c"], "b", "a", true), null); // すでに a の後ろ
  assert.equal(moveBefore(["a", "b", "c"], "a", "b", false), null); // すでに b の前
  assert.equal(moveBefore(["a", "b", "c"], "a", "a", true), null); // 自分自身
  assert.equal(moveBefore(["a", "b", "c"], "x", "a", true), null);
  assert.equal(moveBefore(["a", "b", "c"], "a", "x", true), null);
});

test("並べ替え：元の並びは変えない", () => {
  const ids = ["a", "b", "c"];
  moveBefore(ids, "c", "a", false);
  assert.deepEqual(ids, ["a", "b", "c"]);
});

test("並び順の適用：覚えた順に先頭へ並べ、無いものは元の並びのまま最後に付く", () => {
  const items = [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }];
  assert.deepEqual(sortByOrder(items, ["c", "a"]).map((x) => x.id), ["c", "a", "b", "d"]);
  assert.deepEqual(sortByOrder(items, ["d", "c", "b", "a"]).map((x) => x.id), ["d", "c", "b", "a"]);
});

test("並び順の適用：何も覚えていなければそのまま。一覧に無い ID と重なった ID は無視する", () => {
  const items = [{ id: "a" }, { id: "b" }];
  assert.equal(sortByOrder(items, []), items);
  assert.deepEqual(sortByOrder(items, ["x", "b", "b"]).map((x) => x.id), ["b", "a"]);
});

test("ふだんのアーティストの一覧には、アルバムアーティストも出し、まとめ用の名前は除く", () => {
  const base = { artist: "まふ; そら", albumArtist: "雨上がり", taggedAlbumArtist: "雨上がり" } as Track;
  assert.deepEqual(artistNamesOf(base, false), ["まふ", "そら", "雨上がり"]);
  assert.deepEqual(artistNamesOf(base, true), ["雨上がり"]);
  assert.deepEqual(artistNamesOf({ ...base, taggedAlbumArtist: "Various Artists" }, false), ["まふ", "そら"]);
  assert.deepEqual(artistNamesOf({ ...base, taggedAlbumArtist: "まふ" }, false), ["まふ", "そら"]);
});

test("編集の窓の保存：開いているあいだにほかで足された曲は、末尾に残す", () => {
  // 開いた時点 a b c、ほかの端末で d が足された。窓では b を外し、c を先頭へ
  assert.deepEqual(keepAddedElsewhere(["a", "b", "c"], ["a", "b", "c", "d"], ["c", "a"]), ["c", "a", "d"]);
  // ほかで何も足されていなければ、窓の並びのまま
  assert.deepEqual(keepAddedElsewhere(["a", "b"], ["a", "b"], ["b"]), ["b"]);
  // 窓で外した曲は、今の中身に残っていても戻さない
  assert.deepEqual(keepAddedElsewhere(["a", "b"], ["a", "b", "x"], ["a"]), ["a", "x"]);
});
