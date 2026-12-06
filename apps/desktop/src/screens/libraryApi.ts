// ライブラリの操作の窓口。
// 接続先があれば Mujica API を使い、なければ端末の中だけのデモ（サーバーを使わない）に振り分ける。
// デモの曲と変更はサーバーに届かず、実際のライブラリとは共有しない。
import {
  createPlaylist,
  deletePlaylist,
  listPlaylists,
  listTracks,
  relinkCandidates,
  relinkTrack,
  removeTrack,
  renamePlaylist,
  reorderPlaylists,
  rescanTrack,
  setPlaylistTracks,
  type ApiTrack,
  type Playlist,
  type RelinkCandidates,
  type TrackList,
} from "../qiDrive/client";
import { playlistNameError } from "./libraryData";
import { t } from "../i18n";
import { describeError } from "../qiDrive/errors";

export type LibraryApi = {
  listTracks(q: string, limit: number, offset: number): Promise<TrackList>;
  listPlaylists(): Promise<Playlist[]>;
  createPlaylist(name: string, trackIds?: string[]): Promise<Playlist>;
  setPlaylistTracks(id: string, trackIds: string[]): Promise<Playlist>;
  renamePlaylist(id: string, name: string): Promise<Playlist>;
  reorderPlaylists(ids: string[]): Promise<unknown>; // ids は上から順に並べた ID
  deletePlaylist(id: string): Promise<unknown>;
  removeTrack(id: string): Promise<unknown>;
  rescanTrack(id: string): Promise<ApiTrack>;
  relinkCandidates(id: string): Promise<RelinkCandidates>;
  relinkTrack(id: string, path: string): Promise<ApiTrack>;
};

// Mujica API を使う窓口。
export function serverApi(baseUrl: string): LibraryApi {
  return {
    listTracks: (q, limit, offset) => listTracks(baseUrl, q, limit, offset),
    listPlaylists: () => listPlaylists(baseUrl),
    async createPlaylist(name, trackIds = []) {
      const created = await createPlaylist(baseUrl, name);
      if (trackIds.length === 0) return created;
      try {
        return await setPlaylistTracks(baseUrl, created.id, trackIds);
      } catch (saveError) {
        try {
          await deletePlaylist(baseUrl, created.id);
        } catch (cleanupError) {
          throw new Error(t("err.leftover", { name: created.name, save: describeError(String(saveError)), cleanup: describeError(String(cleanupError)) }));
        }
        throw saveError;
      }
    },
    setPlaylistTracks: (id, trackIds) => setPlaylistTracks(baseUrl, id, trackIds),
    renamePlaylist: (id, name) => renamePlaylist(baseUrl, id, name),
    reorderPlaylists: (ids) => reorderPlaylists(baseUrl, ids),
    deletePlaylist: (id) => deletePlaylist(baseUrl, id),
    removeTrack: (id) => removeTrack(baseUrl, id),
    rescanTrack: (id) => rescanTrack(baseUrl, id),
    relinkCandidates: (id) => relinkCandidates(baseUrl, id),
    relinkTrack: (id, path) => relinkTrack(baseUrl, id, path),
  };
}

// デモのライブラリ（端末の中だけ）。API の曲と同じ形で持つ。
const DEMO_TRACKS: ApiTrack[] = [
  { id: "demo-1", source_path: "demo/1.wav", title: "夕暮れの駅", artist: "青い波", album: "ふたりの季節", genre: "ポップス", duration_ms: 214_000, format: "Wav" },
  { id: "demo-2", source_path: "demo/2.wav", title: "午後の散歩", artist: "青い波", album: "ふたりの季節", genre: "ポップス", duration_ms: 187_000, format: "Wav" },
  { id: "demo-3", source_path: "demo/3.wav", title: "雨の窓辺", artist: "灰色の猫", album: "静かな部屋", genre: "ジャズ", duration_ms: 302_000, format: "Wav" },
  { id: "demo-4", source_path: "demo/4.wav", title: "ひだまり", artist: "灰色の猫", album: "静かな部屋", genre: "ジャズ", duration_ms: 258_000, format: "Wav" },
  { id: "demo-5", source_path: "demo/5.wav", title: "星の数え方", artist: "夜の図書館", album: "深夜の本棚", genre: "アンビエント", duration_ms: 365_000, format: "Wav" },
  { id: "demo-6", source_path: "demo/6.wav", title: "帰り道", artist: "夜の図書館", album: "深夜の本棚", genre: "アンビエント", duration_ms: 241_000, format: "Wav" },
];

const DEMO_TIME = "2026-01-01T00:00:00Z";

// デモのプレイリスト（並びは track_ids どおり）。
function demoPlaylists(): Playlist[] {
  return [
    { id: "demo-morning", name: "朝のリスト", created_at: DEMO_TIME, updated_at: DEMO_TIME, track_ids: ["demo-2", "demo-4"] },
    { id: "demo-night", name: "夜更かし", created_at: DEMO_TIME, updated_at: DEMO_TIME, track_ids: ["demo-5", "demo-6", "demo-3"] },
  ];
}

// デモの状態（このアプリを開いている間だけ残る）。
let demoTracks: ApiTrack[] = DEMO_TRACKS.map((t) => ({ ...t }));
let demoLists: Playlist[] = demoPlaylists();
let demoSeq = 0;

// 検索語（タイトル・アーティスト・アルバム）で絞る。サーバーと同じく、大文字小文字は区別しない。
function matches(track: ApiTrack, q: string): boolean {
  if (!q) return true;
  const needle = q.toLowerCase();
  return [track.title, track.artist, track.album].some((s) => (s ?? "").toLowerCase().includes(needle));
}

function findList(id: string): Playlist {
  const found = demoLists.find((p) => p.id === id);
  if (!found) throw new Error(t("err.playlistNotFound"));
  return found;
}

// デモの窓口。通信はせず、メモリの中で動く。
export const demoApi: LibraryApi = {
  async listTracks(q, limit, offset) {
    const hits = demoTracks.filter((t) => matches(t, q.trim()));
    return { items: hits.slice(offset, offset + limit), total: hits.length, limit, offset };
  },
  async listPlaylists() {
    return demoLists.map((p) => ({ ...p, track_ids: [...p.track_ids] }));
  },
  async createPlaylist(name, trackIds = []) {
    const trimmed = name.trim();
    const problem = playlistNameError(trimmed);
    if (problem) throw new Error(problem);
    const known = new Set(demoTracks.map((t) => t.id));
    const missing = trackIds.find((id) => !known.has(id));
    if (missing !== undefined) throw new Error(t("err.trackNotFoundId", { id: String(missing) }));
    demoSeq += 1;
    const created: Playlist = { id: `demo-new-${demoSeq}`, name: trimmed, created_at: DEMO_TIME, updated_at: DEMO_TIME, track_ids: [...trackIds] };
    demoLists = [...demoLists, created];
    return { ...created };
  },
  async setPlaylistTracks(id, trackIds) {
    const known = new Set(demoTracks.map((t) => t.id));
    const missing = trackIds.find((t) => !known.has(t));
    if (missing) throw new Error(t("err.trackNotFoundId", { id: String(missing) }));
    const plist = findList(id);
    const updated = { ...plist, track_ids: [...trackIds] };
    demoLists = demoLists.map((p) => (p.id === id ? updated : p));
    return { ...updated };
  },
  async renamePlaylist(id, name) {
    const trimmed = name.trim();
    const problem = playlistNameError(trimmed);
    if (problem) throw new Error(problem);
    const updated = { ...findList(id), name: trimmed };
    demoLists = demoLists.map((p) => (p.id === id ? updated : p));
    return { ...updated };
  },
  async reorderPlaylists(ids) {
    // 一覧に無いものは、今の順のまま最後に付く（サーバーと同じ）
    const known = new Set(demoLists.map((p) => p.id));
    if (ids.some((id) => !known.has(id))) throw new Error(t("err.playlistNotFound"));
    if (new Set(ids).size !== ids.length) throw new Error(t("err.playlistDup"));
    const first = ids.map((id) => findList(id));
    demoLists = [...first, ...demoLists.filter((p) => !ids.includes(p.id))];
    return undefined;
  },
  async deletePlaylist(id) {
    findList(id);
    demoLists = demoLists.filter((p) => p.id !== id);
    return undefined;
  },
  async removeTrack(id) {
    if (!demoTracks.some((t) => t.id === id)) throw new Error(t("err.trackNotFound"));
    demoTracks = demoTracks.filter((t) => t.id !== id);
    // プレイリストからも外れる（サーバーと同じ）
    demoLists = demoLists.map((p) => ({ ...p, track_ids: p.track_ids.filter((t) => t !== id) }));
    return undefined;
  },
  async rescanTrack(id) {
    const found = demoTracks.find((t) => t.id === id);
    if (!found) throw new Error(t("err.trackNotFound"));
    return { ...found };
  },
  async relinkCandidates() {
    // デモには Qi Drive のファイルが無いので、移動先の候補も無い
    return { items: [], truncated: false };
  },
  async relinkTrack() {
    throw new Error(t("err.demoRelink"));
  },
};

// デモの一覧を最初の状態に戻す（テスト用）。
export function resetDemo(): void {
  demoTracks = DEMO_TRACKS.map((t) => ({ ...t }));
  demoLists = demoPlaylists();
}
