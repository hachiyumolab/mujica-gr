import assert from "node:assert/strict";
import test from "node:test";
import { BACKUP_FORMAT, backupLibrary, parseBackup } from "./deviceBackup/format";
import { countUnresolvedTracks, mergeBackupProfile, planPlaylistRestore } from "./deviceBackup/merge";
import { emptyProfile } from "./listening/listeningData";
import type { LocalPlaylist } from "./qiDrive/client";

const song = { id: "a", contentHash: "same", title: "テスト曲", artist: "テスト", album: "一枚目" };
const fixture = () => ({
  format: BACKUP_FORMAT,
  version: 1,
  createdAt: 2000,
  library: "server",
  preferences: { "mujica.zoom": "1.2", "mujica.baseUrl": "試験用の除外対象" },
  profile: { ...emptyProfile(), currentSince: 1000, lists: { "personal-current": [song], "personal-favorites": [] } },
  listens: [{ id: "1", startedAt: 1200, counted: true, track: song, scope: "除外対象" }],
  playlists: [{ name: "リスト", trackIds: ["a", "a"] }],
});

test("形式：接続先や履歴の接続識別子を取り込まず、曲順を保つ", () => {
  const backup = parseBackup(JSON.stringify(fixture()));
  assert.deepEqual(backup.preferences, { "mujica.zoom": "1.2" });
  assert.deepEqual(backup.listens[0], { id: "1", startedAt: 1200, counted: true, track: { ...song, albumArtist: undefined, genre: undefined } });
  assert.deepEqual(backup.playlists[0].trackIds, ["a"]);
  assert.equal(backupLibrary("server:例"), "server");
});

test("形式：名前を変える前の形式名（mujica-gr-desktop）のバックアップも読める", () => {
  const backup = parseBackup(JSON.stringify({ ...fixture(), format: "mujica-gr-desktop" }));
  assert.equal(backup.format, BACKUP_FORMAT); // 読み込んだあとは、新しい形式名にそろう
  assert.equal(backup.playlists.length, 1);
  assert.throws(() => parseBackup(JSON.stringify({ ...fixture(), format: "他のアプリ" })));
});

test("形式：未知の版、範囲外の値、曲の欠落、集計値の型違いを拒否する", () => {
  const source = fixture();
  assert.throws(() => parseBackup(JSON.stringify({ ...source, version: 2 })), /このバージョン/);
  assert.throws(() => parseBackup(JSON.stringify({ ...source, createdAt: 8.64e15 })), /正しく/);
  assert.throws(() => parseBackup(JSON.stringify({ ...source, preferences: { "mujica.zoom": "3" } })), /正しく/);
  assert.throws(() => parseBackup(JSON.stringify({ ...source, listens: [{ ...source.listens[0], counted: "true" }] })), /正しく/);
  assert.throws(() => parseBackup(JSON.stringify({ ...source, listens: [{ ...source.listens[0], track: {} }] })), /正しく/);
});

test("個人リスト：既存の順序を保ち、ID が変わった音源と過去の選曲が重複しない", () => {
  const existing = emptyProfile();
  existing.lists["personal-current"].push({ ...song, id: "a-new" });
  const input = fixture().profile;
  input.lists["personal-current"].push({ ...song, id: "b", contentHash: "another" });
  input.past.push({ id: "p", startedAt: 1000, endedAt: 2000, tracks: [song] });
  const merged = mergeBackupProfile(existing, input);
  assert.deepEqual(merged.lists["personal-current"].map(({ id }) => id), ["a-new", "b"]);
  assert.equal(merged.currentSince, 1000);
  assert.equal(merged.past.length, 1);
  assert.equal(mergeBackupProfile(merged, input), merged);
});

test("復元前確認：履歴と個人リストに記録された同じ未照合曲を一度だけ数える", () => {
  const source = fixture();
  source.profile.past.push({ id: "past", startedAt: 1000, endedAt: 2000, tracks: [{ ...song, id: "older-id" }] });
  const backup = parseBackup(JSON.stringify(source));
  assert.equal(countUnresolvedTracks(backup, () => undefined), 1);
  assert.equal(countUnresolvedTracks(backup, () => "new-id"), 0);
});

const playlist = (name: string, track_ids: string[], remote_id: string | null = null): LocalPlaylist =>
  ({ id: name, name, track_ids, remote_id, updated_at: "" });

test("端末リスト：欠けた曲のあるリストは保留し、同名で内容が違うものを別名で足す", () => {
  const input = [{ name: "朝", trackIds: ["b", "a"] }, { name: "夜", trackIds: ["missing"] }, { name: "空", trackIds: [] }];
  const existing = [playlist("朝", ["a", "b"]), playlist("空", [], "同期済み")];
  const first = planPlaylistRestore(input, existing, new Set(["a", "b"]));
  assert.deepEqual(first.ready.map(({ name }) => name), ["朝（復元）", "空（復元）"]);
  assert.deepEqual(first.pending, [{ name: "夜", count: 1 }]);
  const second = planPlaylistRestore(input,
    [...existing, ...first.ready.map(({ name, trackIds }) => playlist(name, trackIds))], new Set(["a", "b", "missing"]));
  assert.deepEqual(second.ready, [{ name: "夜", trackIds: ["missing"] }]);
  assert.equal(second.skipped, 2);
});

test("端末リスト：復元名の連番に欠番ができても再試行で複製しない", () => {
  const name = "🎵".repeat(200);
  const restoredName = `${"🎵".repeat(194)}（復元 2）`;
  const input = [{ name, trackIds: ["a"] }];
  const existing = [playlist(name, ["b"]), playlist(restoredName, ["a"])];
  assert.deepEqual(planPlaylistRestore(input, existing, new Set(["a", "b"])), { ready: [], skipped: 1, pending: [] });
});
