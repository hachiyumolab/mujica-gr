// ライブラリの操作の窓口。
// 接続先があれば Mujica API を使い、なければ端末の中だけのデモ（サーバーを使わない）に振り分ける。
// デモの曲と変更はサーバーに届かず、実際のライブラリとは共有しない。
import {
  createLocalPlaylist,
  listLocalPlaylists,
  listLocalTracks,
  setLocalPlaylistTracks,
  type LocalTrack,
  createPlaylist,
  deletePlaylist,
  listPlaylists,
  listTracks,
  relinkCandidates,
  relinkTrack,
  removeTrack,
  renamePlaylist,
  rescanTrack,
  setPlaylistTracks,
  type ApiTrack,
  type Playlist,
  type RelinkCandidates,
  type TrackList,
} from "../qiDrive/client";
import { playlistNameError } from "./libraryData";

export type LibraryApi = {
  listTracks(q: string, limit: number, offset: number): Promise<TrackList>;
  listPlaylists(): Promise<Playlist[]>;
  createPlaylist(name: string): Promise<Playlist>;
  setPlaylistTracks(id: string, trackIds: string[]): Promise<Playlist>;
  renamePlaylist(id: string, name: string): Promise<Playlist>;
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
    createPlaylist: (name) => createPlaylist(baseUrl, name),
    setPlaylistTracks: (id, trackIds) => setPlaylistTracks(baseUrl, id, trackIds),
    renamePlaylist: (id, name) => renamePlaylist(baseUrl, id, name),
    deletePlaylist: (id) => deletePlaylist(baseUrl, id),
    removeTrack: (id) => removeTrack(baseUrl, id),
    rescanTrack: (id) => rescanTrack(baseUrl, id),
    relinkCandidates: (id) => relinkCandidates(baseUrl, id),
    relinkTrack: (id, path) => relinkTrack(baseUrl, id, path),
  };
}

// デモの追加日時（開いた日から何日前か）。サーバーと同じ「YYYY-MM-DD HH:MM:SS」（UTC）の形にする。
// 「最近追加した項目」の期間（7 日・30 日・それより前）を、デモでも試せるようにするため
function daysAgo(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 19).replace("T", " ");
}

// デモの 1 曲（よく使う項目だけを引数にする）
function demoTrack(
  n: number,
  title: string,
  artist: string,
  album: string,
  genre: string,
  seconds: number,
  extra: { albumArtist?: string; year: number; track: number; disc?: number; addedDaysAgo: number },
): ApiTrack {
  return {
    id: `demo-${n}`,
    source_path: `demo/${n}.wav`,
    title,
    artist,
    album_artist: extra.albumArtist ?? artist,
    album,
    genre,
    duration_ms: seconds * 1000,
    format: "Wav",
    year: extra.year,
    track_number: extra.track,
    disc_number: extra.disc ?? 1,
    added_at: daysAgo(extra.addedDaysAgo),
  };
}

// デモのライブラリ（端末の中だけ）。API の曲と同じ形で持つ。
// 2 枚組のアルバム（青の記録）と、曲ごとにアーティストが違うアルバム（夏のコンピレーション）も入れて、画面を一通り試せるようにする
const DEMO_TRACKS: ApiTrack[] = [
  demoTrack(1, "夕暮れの駅", "青い波", "ふたりの季節", "ポップス", 214, { year: 2024, track: 1, addedDaysAgo: 2 }),
  demoTrack(2, "午後の散歩", "青い波", "ふたりの季節", "ポップス", 187, { year: 2024, track: 2, addedDaysAgo: 2 }),
  demoTrack(3, "雨の窓辺", "灰色の猫", "静かな部屋", "ジャズ", 302, { year: 2019, track: 1, addedDaysAgo: 45 }),
  demoTrack(4, "ひだまり", "灰色の猫", "静かな部屋", "ジャズ", 258, { year: 2019, track: 2, addedDaysAgo: 45 }),
  demoTrack(5, "星の数え方", "夜の図書館", "深夜の本棚", "アンビエント", 365, { year: 2021, track: 1, addedDaysAgo: 90 }),
  demoTrack(6, "帰り道", "夜の図書館", "深夜の本棚", "アンビエント", 241, { year: 2021, track: 2, addedDaysAgo: 90 }),
  demoTrack(7, "海辺のバス", "青い波", "ふたりの季節", "ポップス", 199, { year: 2024, track: 3, addedDaysAgo: 2 }),
  demoTrack(8, "はじまりの歌", "青い波", "青の記録", "ポップス", 230, { year: 2022, track: 1, disc: 1, addedDaysAgo: 12 }),
  demoTrack(9, "遠い灯り", "青い波", "青の記録", "ポップス", 205, { year: 2022, track: 2, disc: 1, addedDaysAgo: 12 }),
  demoTrack(10, "はじまりの歌（ライブ）", "青い波", "青の記録", "ポップス", 262, { year: 2022, track: 1, disc: 2, addedDaysAgo: 12 }),
  demoTrack(11, "おわりに", "青い波", "青の記録", "ポップス", 180, { year: 2022, track: 2, disc: 2, addedDaysAgo: 12 }),
  demoTrack(12, "夏の終わり", "青い波", "夏のコンピレーション", "ポップス", 221, { albumArtist: "いろいろなアーティスト", year: 2025, track: 1, addedDaysAgo: 1 }),
  demoTrack(13, "風鈴", "灰色の猫", "夏のコンピレーション", "ジャズ", 196, { albumArtist: "いろいろなアーティスト", year: 2025, track: 2, addedDaysAgo: 1 }),
  demoTrack(14, "夜の散歩道", "夜の図書館", "夏のコンピレーション", "アンビエント", 284, { albumArtist: "いろいろなアーティスト", year: 2025, track: 3, addedDaysAgo: 1 }),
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
  if (!found) throw new Error("プレイリストが見つかりません");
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
  async createPlaylist(name) {
    const trimmed = name.trim();
    const problem = playlistNameError(trimmed);
    if (problem) throw new Error(problem);
    demoSeq += 1;
    const created: Playlist = { id: `demo-new-${demoSeq}`, name: trimmed, created_at: DEMO_TIME, updated_at: DEMO_TIME, track_ids: [] };
    demoLists = [...demoLists, created];
    return { ...created };
  },
  async setPlaylistTracks(id, trackIds) {
    const known = new Set(demoTracks.map((t) => t.id));
    const missing = trackIds.find((t) => !known.has(t));
    if (missing) throw new Error(`曲が見つかりません: ${missing}`);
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
  async deletePlaylist(id) {
    findList(id);
    demoLists = demoLists.filter((p) => p.id !== id);
    return undefined;
  },
  async removeTrack(id) {
    if (!demoTracks.some((t) => t.id === id)) throw new Error("曲が見つかりません");
    demoTracks = demoTracks.filter((t) => t.id !== id);
    // プレイリストからも外れる（サーバーと同じ）
    demoLists = demoLists.map((p) => ({ ...p, track_ids: p.track_ids.filter((t) => t !== id) }));
    return undefined;
  },
  async rescanTrack(id) {
    const found = demoTracks.find((t) => t.id === id);
    if (!found) throw new Error("曲が見つかりません");
    return { ...found };
  },
  async relinkCandidates() {
    // デモには Qi Drive のファイルが無いので、移動先の候補も無い
    return { items: [], truncated: false };
  },
  async relinkTrack() {
    throw new Error("デモでは移動先を直せません");
  },
};

// デモの一覧を最初の状態に戻す（テスト用）。
export function resetDemo(): void {
  demoTracks = DEMO_TRACKS.map((t) => ({ ...t }));
  demoLists = demoPlaylists();
}

// 端末のライブラリの窓口（サーバーを使わない）。曲は画面の既存の形（ApiTrack）に合わせて返す。
// サーバーにしかない操作（登録解除・再スキャン・移動先の修復・プレイリストの名前変更と削除）は使えない。
const notOnDevice = (): never => {
  throw new Error("端末のライブラリでは、この操作は使えません（サーバーの操作です）");
};

function toApiTrack(track: LocalTrack): ApiTrack {
  return {
    id: track.id,
    source_path: track.path,
    title: track.title,
    artist: track.artist,
    album_artist: track.album_artist,
    album: track.album,
    genre: track.genre,
    duration_ms: track.duration_ms,
    format: track.format,
    has_cover: false,
    source_missing: false,
  };
}

export const localApi: LibraryApi = {
  async listTracks(q) {
    const items = (await listLocalTracks(q.trim())).map(toApiTrack);
    return { items, total: items.length, limit: items.length, offset: 0 };
  },
  async listPlaylists() {
    const lists = await listLocalPlaylists();
    return lists.map((p) => ({ id: p.id, name: p.name, created_at: "", updated_at: "", track_ids: p.track_ids }));
  },
  async createPlaylist(name) {
    const created = await createLocalPlaylist(name);
    return { id: created.id, name: created.name, created_at: "", updated_at: "", track_ids: [] };
  },
  async setPlaylistTracks(id, trackIds) {
    await setLocalPlaylistTracks(id, trackIds);
    const found = (await listLocalPlaylists()).find((p) => p.id === id);
    return { id, name: found?.name ?? "", created_at: "", updated_at: "", track_ids: trackIds };
  },
  renamePlaylist: notOnDevice,
  deletePlaylist: notOnDevice,
  removeTrack: notOnDevice,
  rescanTrack: notOnDevice,
  relinkCandidates: notOnDevice,
  relinkTrack: notOnDevice,
};
