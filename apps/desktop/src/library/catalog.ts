import type { ApiTrack, LocalPlaylist, LocalTrack, Playlist } from "../qiDrive/client";

export type CatalogTrack = {
  track: ApiTrack;
  server?: ApiTrack;
  device?: LocalTrack;
};

export type LibraryPlaylist = Playlist & {
  scope: "server" | "device" | "demo" | "personal";
  original: Playlist | LocalPlaylist;
  // 曲の追加・取り外し・順番の変更ができるか。サーバーにつながっていなくても、できる
  // （つながっていない間の変更は「未送信の変更」として溜め、つながったら送る）
  writable: boolean;
  // 名前の変更・削除・並べ替えができるか。サーバーのプレイリストは、サーバーにつながっているときだけ
  connected: boolean;
  // サーバーに送っていない変更があるか
  pending: boolean;
};

export type ServerLibrary = { tracks: ApiTrack[]; playlists: Playlist[] };
export type DeviceLibrary = { tracks: LocalTrack[]; playlists: LocalPlaylist[] };

export function makeCatalog(
  server: ServerLibrary | null,
  device: DeviceLibrary,
  online: boolean,
  demo = false,
) {
  const byId = new Map<string, CatalogTrack>();
  const byHash = new Map<string, CatalogTrack>();
  const tracks: CatalogTrack[] = [];
  const localByRemote = new Map(device.playlists.filter((p) => p.remote_id).map((p) => [p.remote_id, p]));
  const deviceIdsShown = new Set<string>();

  for (const raw of server?.tracks ?? []) {
    const hash = raw.content_hash;
    const previous = hash ? byHash.get(hash) : undefined;
    if (previous) {
      byId.set(raw.id, previous);
      // 同一音源の参照先が複数あるなら、実際に再生できる方を使う。
      if (previous.server?.source_missing && !raw.source_missing) {
        previous.server = raw;
        previous.track = { ...raw, id: previous.track.id };
      }
      continue;
    }
    const entry = { track: raw, server: demo ? undefined : raw };
    tracks.push(entry);
    byId.set(raw.id, entry);
    if (hash) byHash.set(hash, entry);
  }

  for (const raw of device.tracks) {
    const shared = byHash.get(raw.content_hash);
    if (shared) {
      shared.device = raw;
      byId.set(raw.id, shared);
      continue;
    }
    const entry = {
      track: {
        id: raw.id,
        source_path: raw.path,
        title: raw.title,
        artist: raw.artist,
        album_artist: raw.album_artist,
        album: raw.album,
        genre: raw.genre,
        duration_ms: raw.duration_ms,
        format: raw.format,
        content_hash: raw.content_hash,
      },
      device: raw,
    };
    tracks.push(entry);
    byId.set(raw.id, entry);
    byHash.set(raw.content_hash, entry);
  }

  function display(original: Playlist | LocalPlaylist, scope: LibraryPlaylist["scope"], id = original.id): LibraryPlaylist {
    return {
      ...original,
      id,
      created_at: "created_at" in original ? original.created_at : "",
      // 画面の曲 ID にそろえる。API に保存するときは元の参照先の ID に戻す。
      track_ids: [...new Set(original.track_ids.map((id) => byId.get(id)?.track.id ?? id))],
      scope,
      original,
      writable: true,
      connected: scope !== "server" || online,
      pending: false,
    };
  }

  const playlists = (server?.playlists ?? []).map((raw) => {
    const local = localByRemote.get(raw.id);
    if (local) deviceIdsShown.add(local.id);
    return local && !online
      ? display(local, "device", raw.id)
      : display(raw, demo ? "demo" : "server");
  });

  for (const raw of device.playlists) {
    if (!deviceIdsShown.has(raw.id)) playlists.push(display(raw, "device", `device:${raw.id}`));
  }

  return { tracks, byId, playlists, display };
}
