// ライブラリの共通の状態（参照先・プレイリスト）。
// サイドバー（プレイリストの一覧・作成・曲のドロップ）とライブラリ画面の両方が使うので、App の外側に置く。
import { createContext, useCallback, useContext, useMemo, useState } from "react";
import type { DragEvent, ReactNode } from "react";
import type { Playlist } from "../qiDrive/client";
import { demoApi, localApi, serverApi, type LibraryApi } from "../screens/libraryApi";
import { appendTrackIds } from "../screens/libraryData";

// 参照先：Mujica のライブラリ（接続先が無ければデモ）／この端末のライブラリ
export type Mode = "server" | "device";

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

type Library = {
  mode: Mode;
  setMode: (mode: Mode) => void;
  api: LibraryApi; // 参照先に合わせた窓口
  playlists: Playlist[];
  setPlaylists: (update: Playlist[] | ((ps: Playlist[]) => Playlist[])) => void;
  reloadToken: number; // 増えると、ライブラリが曲とプレイリストを読み直す（取り込みが終わったときなど）
  reload: () => void;
  createPlaylist: (name: string, trackIds?: string[]) => Promise<Playlist>;
  addToPlaylist: (playlistId: string, trackIds: string[]) => Promise<string>; // 結果の文を返す
};

const LibraryContext = createContext<Library | null>(null);

export function LibraryProvider({ baseUrl, children }: { baseUrl: string; children: ReactNode }) {
  const [mode, setMode] = useState<Mode>("server");
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [reloadToken, setReloadToken] = useState(0);

  // 接続先が無ければ、端末の中だけのデモで動く
  const api: LibraryApi = useMemo(() => {
    if (mode === "device") return localApi;
    return baseUrl ? serverApi(baseUrl) : demoApi;
  }, [baseUrl, mode]);

  const reload = useCallback(() => setReloadToken((n) => n + 1), []);

  // 新しいプレイリストを作り、一覧の最後に足す
  const createPlaylist = useCallback(
    async (name: string, trackIds?: string[]) => {
      const created = await api.createPlaylist(name, trackIds);
      setPlaylists((ps) => [...ps, created]);
      return created;
    },
    [api],
  );

  // プレイリストの末尾に曲を足す（入っている曲は飛ばす）
  const addToPlaylist = useCallback(
    async (playlistId: string, trackIds: string[]) => {
      const target = playlists.find((p) => p.id === playlistId);
      if (!target) throw new Error("プレイリストが見つかりません");
      const next = appendTrackIds(target.track_ids, trackIds);
      if (next === null) {
        return trackIds.length === 1
          ? `その曲は「${target.name}」にすでにあります`
          : `選んだ曲は、すべて「${target.name}」にあります`;
      }
      const updated = await api.setPlaylistTracks(target.id, next);
      setPlaylists((ps) => ps.map((p) => (p.id === updated.id ? updated : p)));
      const added = next.length - target.track_ids.length;
      return added === 1 ? `「${target.name}」に追加しました` : `「${target.name}」に ${added} 曲を追加しました`;
    },
    [api, playlists],
  );

  const value: Library = {
    mode,
    setMode,
    api,
    playlists,
    setPlaylists,
    reloadToken,
    reload,
    createPlaylist,
    addToPlaylist,
  };
  return <LibraryContext.Provider value={value}>{children}</LibraryContext.Provider>;
}

export function useLibrary(): Library {
  const library = useContext(LibraryContext);
  if (!library) throw new Error("useLibrary は LibraryProvider の中で使ってください");
  return library;
}
