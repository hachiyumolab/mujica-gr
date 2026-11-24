// ライブラリの曲の変換と、再生 URL のテスト。実行: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { toTrack, audioUrl, playlistTracks } from "./libraryData.ts";
import type { ApiTrack } from "../qiDrive/client.ts";
import type { Track } from "./libraryData.ts";

const track = (id: string): Track => ({
  id,
  title: `曲${id}`,
  artist: "",
  album: "",
  genre: "",
  durationSec: 1,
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
    album: "夏",
    genre: "ポップス",
    durationSec: 215,
  });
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

test("再生 URL：接続先の末尾の / を取り除き、曲 ID をエスケープする", () => {
  assert.equal(audioUrl("http://100.1.2.3:3920/", "7"), "http://100.1.2.3:3920/api/v1/library/tracks/7/audio");
  assert.equal(audioUrl(" http://h:1 ", "a/b"), "http://h:1/api/v1/library/tracks/a%2Fb/audio");
});
