import assert from "node:assert/strict";
import test from "node:test";
import { THUMB_MAX, THUMB_MIN, boxFrom, clampSize, clampTileSize, defaultDir, dirLabels, dirOrder, isGroupSortFor, overlaps, sortGroups, songSortLabel, trackColumns, groupColumnVisible, wheelTileStep, pinchColumns } from "./gridView";

type G = { name: string; artist: string; added: string; count: number };
const get = { name: (g: G) => g.name, artist: (g: G) => g.artist, added: (g: G) => g.added, count: (g: G) => g.count };
const groups: G[] = [
  { name: "曲10", artist: "B", added: "2026-01-02 00:00:00", count: 3 },
  { name: "", artist: "A", added: "", count: 9 },
  { name: "曲2", artist: "A", added: "2026-03-01 00:00:00", count: 3 },
];

test("並び順：名前の昇順は数字を数として比べ、名前の無いものは最後", () => {
  assert.deepEqual(sortGroups(groups, { key: "name", dir: "asc" }, get).map((g) => g.name), ["曲2", "曲10", ""]);
});

test("並び順：名前の降順でも、名前の無いものは最後", () => {
  assert.deepEqual(sortGroups(groups, { key: "name", dir: "desc" }, get).map((g) => g.name), ["曲10", "曲2", ""]);
});

test("並び順：アーティスト順は、同じアーティストなら名前順", () => {
  assert.deepEqual(sortGroups(groups, { key: "artist", dir: "asc" }, get).map((g) => g.name), ["曲2", "", "曲10"]);
  assert.deepEqual(sortGroups(groups, { key: "artist", dir: "desc" }, get).map((g) => g.name), ["曲10", "曲2", ""]);
});

test("並び順：追加日は新しい順・古い順どちらでも、日時の分からないものは最後", () => {
  assert.deepEqual(sortGroups(groups, { key: "added", dir: "desc" }, get).map((g) => g.name), ["曲2", "曲10", ""]);
  assert.deepEqual(sortGroups(groups, { key: "added", dir: "asc" }, get).map((g) => g.name), ["曲10", "曲2", ""]);
});

test("並び順：曲数は多い順・少ない順で、同じなら名前の昇順", () => {
  assert.deepEqual(sortGroups(groups, { key: "count", dir: "desc" }, get).map((g) => g.name), ["", "曲2", "曲10"]);
  assert.deepEqual(sortGroups(groups, { key: "count", dir: "asc" }, get).map((g) => g.name), ["曲2", "曲10", ""]);
});

test("並び順：元の配列は変えない", () => {
  const before = groups.map((g) => g.name);
  sortGroups(groups, { key: "name", dir: "asc" }, get);
  assert.deepEqual(groups.map((g) => g.name), before);
});

test("並び順：はじめの向きと、向きの言葉", () => {
  assert.equal(defaultDir("added"), "desc");
  assert.equal(defaultDir("count"), "desc");
  assert.equal(defaultDir("title"), "asc");
  assert.deepEqual(dirOrder("added"), ["desc", "asc"]);
  assert.deepEqual(dirLabels("time"), { asc: "短い順", desc: "長い順" });
});

test("並び順：覚えておいた値が、そのページの選択肢に無ければ使わない", () => {
  assert.equal(isGroupSortFor("albums")({ key: "artist", dir: "desc" }), true);
  assert.equal(isGroupSortFor("genres")({ key: "artist", dir: "asc" }), false); // ジャンルにアーティスト順は無い
  assert.equal(isGroupSortFor("albums")("artist"), false); // 前の形（文字だけ）
});

test("曲の並び順の名前：標準と、何で並べるか・向き", () => {
  assert.equal(songSortLabel(null), "標準");
  assert.equal(songSortLabel({ key: "added", dir: "desc" }), "追加日・新しい順");
  assert.equal(songSortLabel({ key: "title", dir: "desc" }), "曲名・降順");
  assert.equal(songSortLabel({ key: "time", dir: "asc" }), "時間・短い順");
});

test("範囲選択：どちら向きにドラッグしても同じ四角", () => {
  assert.deepEqual(boxFrom({ x: 50, y: 80 }, { x: 10, y: 20 }), { left: 10, top: 20, right: 50, bottom: 80 });
});

test("範囲選択：少しでも重なれば選び、触れていなければ選ばない", () => {
  const band = { left: 0, top: 0, right: 100, bottom: 100 };
  assert.equal(overlaps(band, { left: 90, top: 90, right: 200, bottom: 200 }), true);
  assert.equal(overlaps(band, { left: 100, top: 0, right: 200, bottom: 100 }), false);
  assert.equal(overlaps(band, { left: 0, top: 120, right: 100, bottom: 200 }), false);
});

test("タイルの大きさ：範囲の中の 4px 刻みに丸める", () => {
  assert.equal(clampTileSize(161), 160);
  assert.equal(clampTileSize(10), 120);
  assert.equal(clampTileSize(999), 280);
  assert.equal(clampTileSize(Number.NaN), 160);
});

test("タイルの大きさ：ホイールは 1 目盛り 12px、ピンチは量に合わせる（上・広げると大きく）", () => {
  assert.equal(wheelTileStep(-100), 12);
  assert.equal(wheelTileStep(100), -12);
  assert.equal(wheelTileStep(-4), 6);
  assert.equal(wheelTileStep(2), -3);
});

test("並び順：再生回数は多い順・少ない順で、同じなら名前の昇順", () => {
  const plays = new Map([["曲10", 5], ["曲2", 1]]);
  const withPlays = { ...get, plays: (g: G) => plays.get(g.name) ?? 0 };
  assert.deepEqual(sortGroups(groups, { key: "plays", dir: "desc" }, withPlays).map((g) => g.name), ["曲10", "曲2", ""]);
  assert.deepEqual(sortGroups(groups, { key: "plays", dir: "asc" }, withPlays).map((g) => g.name), ["", "曲2", "曲10"]);
  assert.equal(songSortLabel({ key: "plays", dir: "desc" }), "再生回数・多い順");
});

test("表のジャケットの大きさ：32〜80px の 4px 刻みに丸める", () => {
  assert.equal(clampSize(49, THUMB_MIN, THUMB_MAX), 48);
  assert.equal(clampSize(50, THUMB_MIN, THUMB_MAX), 52); // ちょうど真ん中は大きいほうへ
  assert.equal(clampSize(10, THUMB_MIN, THUMB_MAX), 32);
  assert.equal(clampSize(200, THUMB_MIN, THUMB_MAX), 80);
});

test("狭い表：補助列から省き、曲名はいつも残す（まだ測っていないときは全部出す）", () => {
  assert.deepEqual(trackColumns(0), { genre: true, album: true, artist: true, time: true, num: true });
  assert.deepEqual(trackColumns(900), { genre: true, album: true, artist: true, time: true, num: true });
  assert.deepEqual(trackColumns(737), { genre: false, album: true, artist: true, time: true, num: true });
  assert.deepEqual(trackColumns(600), { genre: false, album: false, artist: true, time: true, num: true });
  assert.deepEqual(trackColumns(300), { genre: false, album: false, artist: false, time: false, num: false });
  assert.equal(groupColumnVisible("plays", 800), false);
  assert.equal(groupColumnVisible("count", 300), true); // 曲数はいつも出す
  assert.equal(groupColumnVisible("time", 400), true);
  assert.equal(groupColumnVisible("albums", 400), false);
  assert.equal(groupColumnVisible("artist", 539), false);
});

test("ピンチで列の数を変える（広げると減り、閉じると増える。2〜4 列）", () => {
  assert.equal(pinchColumns(3, 1.5), 2);
  assert.equal(pinchColumns(2, 0.7), 3);
  assert.equal(pinchColumns(2, 0.4), 4);
  assert.equal(pinchColumns(4, 1.2), 3);
  assert.equal(pinchColumns(2, 3), 2);
  assert.equal(pinchColumns(3, 1.05), 3);
  assert.equal(pinchColumns(3, Number.NaN), 3);
});
