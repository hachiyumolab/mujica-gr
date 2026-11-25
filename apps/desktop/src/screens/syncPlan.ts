import { suggestFolder } from "./libraryData.ts";

// 端末のライブラリとサーバーの曲を、内容のハッシュで比べる（同期の下準備）。
// 同じ内容は同じハッシュになるので、タグや名前が違っても同じ曲として見分けられる。

export type SyncPlan = {
  onlyDevice: string[]; // 端末にだけある（サーバーに送れる候補）
  onlyServer: string[]; // サーバーにだけある
  shared: string[]; // 両方にある
};

// 端末のハッシュの一覧と、サーバーのハッシュの一覧（まだ無い曲は null）から、三つに分ける。
// 同じハッシュが何度出ても一つに数える。サーバーの null は無視する（比べられないため）。
export function planSync(deviceHashes: string[], serverHashes: (string | null)[]): SyncPlan {
  const device = new Set(deviceHashes);
  const server = new Set(serverHashes.filter((h): h is string => h !== null));
  const onlyDevice: string[] = [];
  const shared: string[] = [];
  for (const hash of device) {
    if (server.has(hash)) shared.push(hash);
    else onlyDevice.push(hash);
  }
  const onlyServer = [...server].filter((hash) => !device.has(hash));
  return { onlyDevice, onlyServer, shared };
}

// アルバムの同じ判定（アルバムアーティスト＋アルバム名。アルバムアーティストが無ければアーティスト）。
export function albumKeyOf(albumArtist: string | null, artist: string | null, album: string | null): string {
  return `${(albumArtist ?? artist ?? "").trim()}\u0000${(album ?? "").trim()}`;
}

// サーバーの曲から、アルバムごとの送り先のフォルダを決める（そのアルバムの曲が一番多いフォルダ）。
// 同じアルバムの曲がサーバーに無ければ、そのアルバムは載っていない（呼び出し側がルートにする）。
export function uploadFolders(
  serverTracks: { source_path: string; artist: string | null; album_artist: string | null; album: string | null }[],
): Map<string, string> {
  const pathsByAlbum = new Map<string, string[]>();
  for (const track of serverTracks) {
    const key = albumKeyOf(track.album_artist, track.artist, track.album);
    const list = pathsByAlbum.get(key) ?? [];
    list.push(track.source_path);
    pathsByAlbum.set(key, list);
  }
  const folders = new Map<string, string>();
  for (const [key, paths] of pathsByAlbum) {
    folders.set(key, suggestFolder(paths));
  }
  return folders;
}

// プレイリストの一覧（名前と、曲の内容のハッシュの並び）。
export type PlaylistSnapshot = { name: string; hashes: string[] };

export type PlaylistPlan = {
  toServer: { name: string; hashes: string[]; skipped: number }[]; // 端末にだけある → サーバーに作る
  toDevice: { name: string; hashes: string[]; skipped: number }[]; // サーバーにだけある → 端末に作る
  sameName: string[]; // 両方にある（統合しない。どちらの内容も変えない）
};

// プレイリストを振り分ける。曲は、作る先にも同じ内容がある曲だけ入れる（無いものは skipped に数える）。
// 同じ名前が両方にあれば、統合せずに sameName へ入れる。同じ名前が一方の中で重なれば、最初のものだけ使う。
export function planPlaylists(
  device: PlaylistSnapshot[],
  server: PlaylistSnapshot[],
  deviceHas: Set<string>,
  serverHas: Set<string>,
): PlaylistPlan {
  const firstByName = <T extends { name: string }>(lists: T[]) => {
    const seen = new Map<string, T>();
    for (const list of lists) if (!seen.has(list.name)) seen.set(list.name, list);
    return seen;
  };
  const deviceByName = firstByName(device);
  const serverByName = firstByName(server);
  const toServer: PlaylistPlan["toServer"] = [];
  const toDevice: PlaylistPlan["toDevice"] = [];
  const sameName: string[] = [];

  const pick = (hashes: string[], has: Set<string>) => {
    const kept = hashes.filter((h) => has.has(h));
    return { hashes: kept, skipped: hashes.length - kept.length };
  };
  for (const list of deviceByName.values()) {
    if (serverByName.has(list.name)) sameName.push(list.name);
    else toServer.push({ name: list.name, ...pick(list.hashes, serverHas) });
  }
  for (const list of serverByName.values()) {
    if (!deviceByName.has(list.name)) toDevice.push({ name: list.name, ...pick(list.hashes, deviceHas) });
  }
  return { toServer, toDevice, sameName };
}
