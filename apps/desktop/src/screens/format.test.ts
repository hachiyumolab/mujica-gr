// 数や長さの書き方のテスト。実行: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { formatAddedDate, formatBitrate, formatCount, formatSampleRate, formatTotal, formatTrackSummary } from "./format.ts";

test("件数：3 けたごとに区切る", () => {
  assert.equal(formatCount(7), "7");
  assert.equal(formatCount(1234), "1,234");
  assert.equal(formatCount(-3), "0");
});

test("合計の長さ：分まで、1 時間を超えたら時間と分。ちょうどの時間は分を付けない", () => {
  assert.equal(formatTotal(0), "0分");
  assert.equal(formatTotal(30), "1分未満");
  assert.equal(formatTotal(31 * 60), "31分");
  assert.equal(formatTotal(65 * 60), "1時間 5分");
  assert.equal(formatTotal(120 * 60), "2時間");
});

test("見出しの補足：曲数と合計の長さ。曲が無ければ曲数だけ", () => {
  assert.equal(formatTrackSummary(12, 48 * 60), "12 曲 ・ 48分");
  assert.equal(formatTrackSummary(0, 0), "0 曲");
});

test("音質の表示：ビットレートとサンプリング周波数。分からなければ「—」", () => {
  assert.equal(formatBitrate(320), "320 kbps");
  assert.equal(formatBitrate(null), "—");
  assert.equal(formatSampleRate(44100), "44.1 kHz");
  assert.equal(formatSampleRate(96000), "96 kHz");
  assert.equal(formatSampleRate(null), "—");
});

test("追加した日：日付だけを出す。読めなければ「—」", () => {
  // 端末の時差によって日付がずれないよう、正午（UTC）で確かめる
  assert.match(formatAddedDate("2026-11-24 12:00:00"), /^2026\/11\/2[45]$/);
  assert.equal(formatAddedDate(""), "—");
});
