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

// 端末の曲のうち、サーバーにまだ無いもの（未アップロード）の ID を集める。
// 端末の曲の ID は内容のハッシュ。サーバーの一覧が読めていないとき（null）は、印を付けない。
export function unsentTrackIds(localIds: string[], serverHashes: Set<string> | null): Set<string> {
  const unsent = new Set<string>();
  if (serverHashes === null) return unsent;
  for (const id of localIds) if (!serverHashes.has(id)) unsent.add(id);
  return unsent;
}

// 端末のプレイリストの曲のうち、サーバーにまだ無いものの数（同じ曲が複数のプレイリストにあれば、その分だけ数える）。
// 同期の前に、「サーバーには入らない曲がある」と知らせるために使う。
export function countUnsentInPlaylists(lists: { hashes: string[] }[], serverHashes: Set<string>): number {
  let count = 0;
  for (const list of lists) for (const hash of list.hashes) if (!serverHashes.has(hash)) count += 1;
  return count;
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

// 同期の判断に使うプレイリスト（端末側）。hashes は曲の内容のハッシュの並び（端末の曲 ID はハッシュ）。
export type LocalPl = { id: string; remoteId: string | null; name: string; updatedAt: string; hashes: string[] };
// 同期の判断に使うプレイリスト（サーバー側）。hashes はサーバーの曲を内容のハッシュに直した並び。
export type RemotePl = { id: string; name: string; updatedAt: string; hashes: string[] };

// 同期の一手。hashes は相手側に実際にある曲だけ（無い曲は skipped に数える）。
export type PlaylistSyncAction =
  | { kind: "createOnServer"; local: LocalPl; hashes: string[]; skipped: number }
  | { kind: "createOnDevice"; remote: RemotePl; hashes: string[]; skipped: number }
  | { kind: "pushToServer"; local: LocalPl; remote: RemotePl; hashes: string[]; skipped: number }
  | { kind: "pullToDevice"; local: LocalPl; remote: RemotePl; hashes: string[]; skipped: number };

// 端末とサーバーのプレイリストを、同期の一手に直す。
// 1) つながっている（remoteId が一致する）ものは、ID で対応づける（名前が変わっても同じもの）。
// 2) つながっていないものは、初回だけ名前で対応づける。
// 3) 対応づいたものは、内容が同じなら相手に合わせて対応づけるだけ。違えば、更新日時が新しいほうを採用する。
//    同時刻は端末を採用する（端末だけにある曲をうっかり消さないため。書き換える前の版は残る）。
// 4) どれにも対応しないものは、相手に作る。
export function planPlaylistSync(
  locals: LocalPl[],
  remotes: RemotePl[],
  deviceHas: Set<string>,
  serverHas: Set<string>,
): PlaylistSyncAction[] {
  const remoteById = new Map(remotes.map((r) => [r.id, r] as const));
  const claimed = new Set<string>();
  const pairs: [LocalPl, RemotePl][] = [];
  const pending: LocalPl[] = [];

  // 1) ID でつながっているもの
  for (const local of locals) {
    const remote = local.remoteId ? remoteById.get(local.remoteId) : undefined;
    if (remote && !claimed.has(remote.id)) {
      claimed.add(remote.id);
      pairs.push([local, remote]);
    } else {
      pending.push(local);
    }
  }
  // 2) まだつながっていないものを、名前で初回だけ対応づける
  const unpaired: LocalPl[] = [];
  for (const local of pending) {
    const remote = remotes.find((r) => r.name === local.name && !claimed.has(r.id));
    if (remote) {
      claimed.add(remote.id);
      pairs.push([local, remote]);
    } else {
      unpaired.push(local);
    }
  }

  const actions: PlaylistSyncAction[] = [];
  const keep = (hashes: string[], has: Set<string>) => {
    const kept = hashes.filter((h) => has.has(h));
    return { hashes: kept, skipped: hashes.length - kept.length };
  };
  // 3) 対応づいたもの
  for (const [local, remote] of pairs) {
    const sameContent =
      local.name === remote.name && local.hashes.length === remote.hashes.length && local.hashes.every((h, i) => h === remote.hashes[i]);
    if (sameContent) {
      actions.push({ kind: "pullToDevice", local, remote, ...keep(remote.hashes, deviceHas) });
    } else if (local.updatedAt >= remote.updatedAt) {
      actions.push({ kind: "pushToServer", local, remote, ...keep(local.hashes, serverHas) });
    } else {
      actions.push({ kind: "pullToDevice", local, remote, ...keep(remote.hashes, deviceHas) });
    }
  }
  // 4) 相手に無いもの
  for (const local of unpaired) {
    actions.push({ kind: "createOnServer", local, ...keep(local.hashes, serverHas) });
  }
  for (const remote of remotes) {
    if (!claimed.has(remote.id)) {
      actions.push({ kind: "createOnDevice", remote, ...keep(remote.hashes, deviceHas) });
    }
  }
  return actions;
}
