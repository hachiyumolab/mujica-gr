import { request } from "./mujica";

export type Playlist = {
  id: string;
  name: string;
  track_ids: string[];
};

export type PlaylistOperation =
  | { type: "list_playlists" }
  | { type: "create_playlist"; name: string }
  | { type: "rename_playlist"; id: string; name: string }
  | { type: "remove_playlist"; id: string }
  | { type: "replace_playlist_tracks"; id: string; track_ids: string[]; expected_track_ids: string[] };

// デモの変更はライブラリと同様、アプリを開いている間だけ保持する。
let demoLists: Playlist[] = [];

export function forgetDemoPlaylistTrack(id: string) {
  demoLists = demoLists.map((list) => ({ ...list, track_ids: list.track_ids.filter((entry) => entry !== id) }));
}

export async function listPlaylists(url: string, demo: boolean) {
  return demo ? demoLists : request<Playlist[]>(url, { type: "list_playlists" });
}

export async function createPlaylist(url: string, demo: boolean, name: string) {
  if (!demo) return request<Playlist>(url, { type: "create_playlist", name });
  const playlist: Playlist = { id: crypto.randomUUID(), name, track_ids: [] };
  demoLists = [...demoLists, playlist];
  return playlist;
}

export async function renamePlaylist(url: string, demo: boolean, playlist: Playlist, name: string) {
  if (!demo) return request<Playlist>(url, { type: "rename_playlist", id: playlist.id, name });
  const renamed = { ...playlist, name };
  demoLists = demoLists.map((entry) => entry.id === playlist.id ? renamed : entry);
  return renamed;
}

export async function removePlaylist(url: string, demo: boolean, id: string) {
  if (demo) demoLists = demoLists.filter((entry) => entry.id !== id);
  else await request<null>(url, { type: "remove_playlist", id });
}

export async function setPlaylistTracks(url: string, demo: boolean, playlist: Playlist, ids: string[]) {
  if (!demo) return request<Playlist>(url, {
    type: "replace_playlist_tracks", id: playlist.id, track_ids: ids, expected_track_ids: playlist.track_ids,
  });
  const updated = { ...playlist, track_ids: ids };
  demoLists = demoLists.map((entry) => entry.id === playlist.id ? updated : entry);
  return updated;
}
