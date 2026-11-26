// 画面の行き先と、戻る／進むの履歴のテスト。実行: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  HISTORY_LIMIT,
  canGoBack,
  canGoForward,
  createHistory,
  currentEntry,
  goBack,
  goForward,
  leaveSearch,
  parseStartView,
  pushView,
  replaceView,
  sameView,
  startKindOf,
  viewAfterSourceChange,
  type View,
} from "./nav.ts";

const songs: View = { kind: "songs" };
const albums: View = { kind: "albums" };
const albumX: View = { kind: "album", key: "A\u0000X" };
const artistA: View = { kind: "artist", name: "A" };

test("同じ画面：種類と中身（名前・ID・検索語・設定の項目）が同じとき", () => {
  assert.equal(sameView(songs, { kind: "songs" }), true);
  assert.equal(sameView(albumX, { kind: "album", key: "A\u0000X" }), true);
  assert.equal(sameView(albumX, { kind: "album", key: "A\u0000Y" }), false);
  assert.equal(sameView({ kind: "search", q: "a" }, { kind: "search", q: "b" }), false);
  assert.equal(sameView({ kind: "settings", section: "sync" }, { kind: "settings", section: "sync" }), true);
  assert.equal(sameView(songs, albums), false);
});

test("移る：履歴が増え、戻る・進むで行き来できる", () => {
  let h = createHistory(songs);
  assert.equal(canGoBack(h), false);
  h = pushView(h, albums);
  h = pushView(h, albumX);
  assert.deepEqual(currentEntry(h).view, albumX);
  h = goBack(h);
  assert.deepEqual(currentEntry(h).view, albums);
  assert.equal(canGoForward(h), true);
  h = goForward(h);
  assert.deepEqual(currentEntry(h).view, albumX);
  assert.equal(canGoForward(h), false);
});

test("移る：今と同じ画面なら履歴を増やさない", () => {
  const h = createHistory(songs);
  assert.equal(pushView(h, { kind: "songs" }), h);
});

test("移る：戻ってから別の画面へ移ると、進むの先は消える", () => {
  let h = pushView(pushView(createHistory(songs), albums), albumX);
  h = goBack(goBack(h));
  h = pushView(h, artistA);
  assert.equal(canGoForward(h), false);
  assert.deepEqual(h.entries.map((e) => e.view.kind), ["songs", "artist"]);
});

test("移る：覚えておく数を超えたら、古いものから捨てる", () => {
  let h = createHistory(songs);
  for (let i = 0; i < HISTORY_LIMIT + 5; i += 1) h = pushView(h, { kind: "artist", name: `a${i}` });
  assert.equal(h.entries.length, HISTORY_LIMIT);
  assert.equal(h.index, HISTORY_LIMIT - 1);
  assert.deepEqual(currentEntry(h).view, { kind: "artist", name: `a${HISTORY_LIMIT + 4}` });
});

test("入口の光：一覧はその入口、詳しい画面は入ってきた入口を引き継ぐ、検索は光らせない", () => {
  let h = createHistory({ kind: "artists" });
  h = pushView(h, artistA);
  h = pushView(h, albumX);
  assert.equal(currentEntry(h).root, "artists");
  h = pushView(h, { kind: "playlist", id: "p1" });
  assert.equal(currentEntry(h).root, "pl:p1");
  h = pushView(h, { kind: "search", q: "夏" });
  assert.equal(currentEntry(h).root, null);
  h = pushView(h, albumX);
  assert.equal(currentEntry(h).root, null);
});

test("置き換え：履歴は増えず、印（id）はそのまま", () => {
  let h = pushView(createHistory(songs), { kind: "search", q: "a" });
  const id = currentEntry(h).id;
  h = replaceView(h, { kind: "search", q: "ab" });
  assert.equal(h.entries.length, 2);
  assert.equal(currentEntry(h).id, id);
  assert.deepEqual(currentEntry(h).view, { kind: "search", q: "ab" });
});

test("検索をやめる：検索の画面を外して、検索の前の画面に戻る（進むの先にも残さない）", () => {
  let h = pushView(pushView(createHistory(songs), albums), { kind: "search", q: "夏" });
  h = leaveSearch(h);
  assert.deepEqual(currentEntry(h).view, albums);
  assert.equal(canGoForward(h), false);
});

test("検索をやめる：検索の前が無ければ曲の一覧。検索の画面でなければ何もしない", () => {
  const first = leaveSearch(createHistory({ kind: "search", q: "a" }));
  assert.deepEqual(currentEntry(first).view, songs);
  const h = createHistory(albums);
  assert.equal(leaveSearch(h), h);
});

test("参照先の切り替え：詳しい画面はその種類の一覧へ。最近追加が無ければアルバムへ", () => {
  assert.deepEqual(viewAfterSourceChange(albumX, true), albums);
  assert.deepEqual(viewAfterSourceChange(artistA, true), { kind: "artists" });
  assert.deepEqual(viewAfterSourceChange({ kind: "playlist", id: "p" }, true), songs);
  assert.deepEqual(viewAfterSourceChange({ kind: "recent" }, false), albums);
  assert.deepEqual(viewAfterSourceChange({ kind: "recent" }, true), { kind: "recent" });
  assert.deepEqual(viewAfterSourceChange({ kind: "settings", section: "sync" }, false), { kind: "settings", section: "sync" });
});

test("起動したときの画面：覚えていた入口の一覧。知らない値は曲、最近追加が無ければアルバム", () => {
  assert.deepEqual(parseStartView("albums", true), albums);
  assert.deepEqual(parseStartView("nope", true), songs);
  assert.deepEqual(parseStartView(null, true), songs);
  assert.deepEqual(parseStartView("recent", false), albums);
  assert.equal(startKindOf(albumX), null);
  assert.equal(startKindOf({ kind: "artists" }), "artists");
});
