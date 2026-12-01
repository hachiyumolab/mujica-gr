// 音楽の一覧と、サイドバーから使うプレイリスト操作を共有する。
import { createContext, useCallback, useContext, useState } from "react";
import type { DragEvent, ReactNode } from "react";
import { appendTrackIds } from "../screens/libraryData";
import { useCatalog } from "./useCatalog";

// ライブラリで見ている一覧。`pl:` の後ろはプレイリストの ID。
export type View = "home" | "songs" | "albums" | "artists" | "genres" | `pl:${string}`;

// ドラッグで曲を運ぶときの種類（サイドバーのプレイリストに落とすと追加する）
export const TRACKS_MIME = "application/x-mujica-tracks";

// つかんだもの（アルバム・アーティスト・プレイリストのジャケットなど）の曲を、まとめて運ぶ。
// ids は曲の ID の並び。サイドバーのプレイリストに落とすと、その曲がすべて追加される。
// 運ぶのは専用の形式だけにする。曲名などの文字（text/plain）も運ぶと、Finder やデスクトップに落としたときに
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
};

const LibraryContext = createContext<Library | null>(null);

export function LibraryProvider({ baseUrl, children }: { baseUrl: string; children: ReactNode }) {
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => setRevision((n) => n + 1), []);
  const library = useCatalog(baseUrl, revision, reload);

  async function addToPlaylist(id: string, trackIds: string[]) {
    const target = library.playlists.find((p) => p.id === id);
    if (!target) throw new Error("プレイリストが見つかりません");
    const next = appendTrackIds(target.track_ids, trackIds);
    if (!next) return `選んだ曲は「${target.name}」にすでにあります`;
    await library.api.setPlaylistTracks(target, next);
    return `「${target.name}」に ${next.length - target.track_ids.length} 曲を追加しました`;
  }

  return <LibraryContext.Provider value={{ ...library, reload, addToPlaylist }}>{children}</LibraryContext.Provider>;
}

export function useLibrary(): Library {
  const library = useContext(LibraryContext);
  if (!library) throw new Error("useLibrary は LibraryProvider の中で使ってください");
  return library;
}
