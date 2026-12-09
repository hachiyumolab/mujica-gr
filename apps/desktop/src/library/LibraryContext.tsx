// 音楽の一覧と、サイドバーから使うプレイリスト操作を共有する。
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { DragEvent, ReactNode } from "react";
import { appendTrackIds, toTrack } from "../screens/libraryData";
import { useCatalog } from "./useCatalog";
import type { LibraryPlaylist } from "./catalog";
import { isPersonalList, MARK_LISTS, PERSONAL_LISTS, trackKey, withoutTrack, type PersonalListId, type TrackMark, type TrackMemory } from "../listening/listeningData";
import { updateProfile } from "../listening/listeningStore";
import { useListening } from "../listening/useListening";
import { useListeningSync } from "../listening/useListeningSync";
import { startAutoServerBackup } from "../deviceBackup/serverBackupAuto";
import { t } from "../i18n";

// ライブラリで見ている一覧。`pl:` の後ろはプレイリストの ID。
export type View = "home" | "reflection" | "game" | "search" | "songs" | "albums" | "artists" | "genres" | "playlists" | `pl:${string}`;

// ドラッグで曲を運ぶときの種類（サイドバーのプレイリストに落とすと追加する）
export const TRACKS_MIME = "application/x-mujica-tracks";

// つかんだもの（アルバム・アーティスト・プレイリストのジャケットなど）の曲を、まとめて運ぶ。
// ids は曲の ID の並び。サイドバーのプレイリストに落とすと、その曲がすべて追加される。
// 運ぶのは専用の形式だけにする。曲名などの文字（text/plain）も運ぶと、ファイル一覧やデスクトップに落としたときに
// 「テキストクリッピング」のファイルができてしまうため
// label は、何も無いところに落として新しいプレイリストを作るときの名前に使う（アルバム名など。専用の形式で運ぶので、文字としては落ちない）
export const TRACKS_LABEL_MIME = "application/x-mujica-label";

// サイドバーでプレイリストをつかんで、並べ替えるときの種類（曲を運ぶものとは別。曲のコピーにはならない）
export const PLAYLIST_MIME = "application/x-mujica-playlist";
export function startTrackDrag(e: DragEvent, ids: string[], label = ""): void {
  e.dataTransfer.effectAllowed = "copy";
  e.dataTransfer.setData(TRACKS_MIME, JSON.stringify(ids));
  if (label) e.dataTransfer.setData(TRACKS_LABEL_MIME, label);
}

// 落とされたものの曲（ID の並び）と名前。曲を運んだものでなければ null
export function readTrackDrag(data: Pick<DataTransfer, "getData">): { ids: string[]; label: string } | null {
  try {
    const ids: unknown = JSON.parse(data.getData(TRACKS_MIME));
    if (!Array.isArray(ids) || ids.length === 0) return null;
    const trackIds = ids.filter((id): id is string => typeof id === "string" && id.length > 0);
    if (trackIds.length === 0) return null;
    return { ids: trackIds, label: data.getData(TRACKS_LABEL_MIME) };
  } catch {
    return null;
  }
}

type Library = ReturnType<typeof useCatalog> & {
  reload: () => void;
  addToPlaylist: (id: string, trackIds: string[]) => Promise<string>;
  listening: ReturnType<typeof useListening>;
  listeningScope: string;
  resolveMemory: (track: TrackMemory) => string | undefined;
  marks: Record<TrackMark, Set<string>>; // 印の付いた曲の ID
  canMark: boolean; // 印を付け外しできる（記録を読み込めた）
  toggleMark: (mark: TrackMark, trackId: string) => Promise<boolean>; // 付けたら true、外したら false
};

const LibraryContext = createContext<Library | null>(null);

export function LibraryProvider({ baseUrl, children }: { baseUrl: string; children: ReactNode }) {
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => setRevision((n) => n + 1), []);
  const library = useCatalog(baseUrl, revision, reload);
  const listeningScope = baseUrl ? `server:${baseUrl.replace(/\/+$/, "")}` : library.demo ? "demo" : "device";
  const listening = useListening(listeningScope);
  useListeningSync(baseUrl, listeningScope);
  // デスクトップ版は、決めたフォルダへ、サーバーのバックアップを 1 日 1 回、自動で保存する
  useEffect(() => startAutoServerBackup(baseUrl), [baseUrl]);
  const { byId, tracks } = library;
  const byHash = useMemo(() => new Map(tracks.flatMap(({ track }) =>
    track.content_hash ? [[track.content_hash, track.id] as const] : [],
  )), [tracks]);
  const resolveMemory = useCallback((track: TrackMemory) =>
    (track.contentHash ? byHash.get(track.contentHash) : undefined) ?? byId.get(track.id)?.track.id,
  [byHash, byId]);
  const memoryOf = useCallback((id: string): TrackMemory | undefined => {
    const raw = byId.get(id)?.track;
    if (!raw) return undefined;
    const { title, artist, album, albumArtist, genre } = toTrack(raw);
    return { id: raw.id, contentHash: raw.content_hash ?? undefined, title, artist, album, albumArtist, genre };
  }, [byId]);

  const { profile, ready } = listening;
  const playlists = useMemo(() => {
    const personal = (Object.keys(PERSONAL_LISTS) as PersonalListId[]).map((id): LibraryPlaylist => {
      const list = {
        id,
        name: PERSONAL_LISTS[id],
        track_ids: [...new Set(profile.lists[id].map((track) => resolveMemory(track) ?? track.id))],
        created_at: "",
        updated_at: String(profile.revision),
      };
      return { ...list, original: list, scope: "personal", writable: ready, connected: false, pending: false };
    });
    return [...personal, ...library.playlists];
  }, [library.playlists, profile, ready, resolveMemory]);

  // 個人リストは既存の編集入口を通し、保存先だけをローカルに切り替える。
  const api: typeof library.api = {
    ...library.api,
    async setPlaylistTracks(target, ids) {
      if (target.scope !== "personal" || !isPersonalList(target.id)) return library.api.setPlaylistTracks(target, ids);
      const id = target.id;
      await updateProfile(listeningScope, (current) => {
        if (String(current.revision) !== target.updated_at) throw new Error(t("err.listChanged"));
        const previous = new Map(current.lists[id].map((track) => [resolveMemory(track) ?? track.id, track]));
        const next = ids.flatMap((trackId) => {
          const memory = memoryOf(trackId) ?? previous.get(trackId);
          return memory ? [memory] : [];
        });
        return {
          ...current,
          currentSince: id === "personal-current" && next.length ? current.currentSince ?? Date.now() : current.currentSince,
          lists: { ...current.lists, [id]: next },
        };
      });
    },
  };

  async function addToPlaylist(id: string, trackIds: string[]) {
    const target = playlists.find((p) => p.id === id);
    if (!target) throw new Error(t("err.playlistNotFound"));
    if (isPersonalList(id)) {
      if (!target.writable) throw new Error(t("err.deviceListFailed"));
      const memories = trackIds.flatMap((trackId) => {
        const track = memoryOf(trackId);
        return track ? [track] : [];
      });
      let added = 0;
      await updateProfile(listeningScope, (current) => {
        const existing = current.lists[id];
        const keys = new Set(existing.flatMap((track) => [trackKey(track), resolveMemory(track) ?? track.id]));
        const distinct = memories.filter((track) => {
          const key = trackKey(track);
          if (keys.has(key) || keys.has(track.id)) return false;
          keys.add(key);
          keys.add(track.id);
          return true;
        });
        added = distinct.length;
        if (!added) return current;
        return {
          ...current,
          currentSince: id === "personal-current" ? current.currentSince ?? Date.now() : current.currentSince,
          lists: { ...current.lists, [id]: [...existing, ...distinct] },
        };
      });
      return added ? t("lib.addedCount", { name: target.name, count: added }) : t("lib.alreadyInSelected", { name: target.name });
    }
    const next = appendTrackIds(target.track_ids, trackIds);
    if (!next) return t("lib.alreadyInSelected", { name: target.name });
    await library.api.setPlaylistTracks(target, next);
    return t("lib.addedCount", { name: target.name, count: next.length - target.track_ids.length });
  }

  // 曲の印（ハートと星）。押すたびに、付ける・外すを切り替える
  const marks = useMemo(() => {
    const of = (mark: TrackMark) => new Set(playlists.find(({ id }) => id === MARK_LISTS[mark])?.track_ids ?? []);
    return { like: of("like"), star: of("star") };
  }, [playlists]);
  async function toggleMark(mark: TrackMark, trackId: string) {
    const memory = memoryOf(trackId);
    if (!memory) throw new Error(t("err.playlistNotFound"));
    const id = MARK_LISTS[mark];
    let on = false;
    await updateProfile(listeningScope, (current) => {
      const tracks = current.lists[id];
      const rest = withoutTrack(tracks, memory, resolveMemory);
      on = rest.length === tracks.length; // 外すものが無ければ、付ける
      return { ...current, lists: { ...current.lists, [id]: on ? [...tracks, memory] : rest } };
    });
    return on;
  }

  return (
    <LibraryContext.Provider value={{ ...library, reload, api, playlists, addToPlaylist, listening, listeningScope, resolveMemory, marks, canMark: ready, toggleMark }}>
      {children}
    </LibraryContext.Provider>
  );
}

export function useLibrary(): Library {
  const library = useContext(LibraryContext);
  if (!library) throw new Error("useLibrary は LibraryProvider の中で使ってください");
  return library;
}
