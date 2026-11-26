// ライブラリのデータと操作の入れ物（アプリ全体で 1 つ）。
// サイドバー（プレイリストの一覧・曲のドロップ）・本文の各画面・設定（同期のあとの読み直し）が、同じデータを使う。
// 前はライブラリ画面の中に持っていたが、サイドバーと設定からも使うようになったので、画面の外に出した。
// 曲は全部読み込んで手元に持つ（検索・並べ替え・アルバムやアーティストへのまとめは、手元で行う）。
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import {
  deleteOffline,
  downloadTrack,
  fetchSyncManifest,
  importLocalFiles,
  offlineFiles,
  uploadFile,
  type Playlist,
} from "../../qiDrive/client";
import { AUDIO_EXTENSIONS } from "../../qiDrive/paths";
import { demoApi, localApi, serverApi, type LibraryApi } from "../libraryApi";
import { silentWavBytes } from "../silentWav";
import {
  appendTrackIds,
  audioUrl,
  coverUrl,
  fetchAllTracks,
  groupAlbums,
  suggestFolder,
  toTrack,
  withoutTrackIds,
  type Album,
  type Track,
} from "../libraryData";
import { groupArtists, type Artist } from "../browse";
import { unsentTrackIds } from "../syncPlan";
import { usePlayer, type QueueItem } from "../../player/PlayerContext";
import { useToast } from "../../ui/Toast";

const PAGE_SIZE = 500; // 一覧 API が 1 回で返せる上限。続きは offset を進めて読む

export type LibraryMode = "server" | "device"; // 参照先：Mujica のライブラリ／この端末のライブラリ

export type Library = {
  mode: LibraryMode;
  setMode: (mode: LibraryMode) => void;
  baseUrl: string;
  isDemo: boolean; // 接続先が無く、サーバーの代わりにデモを見ている
  onServer: boolean; // サーバー（またはデモ）を見ている
  canEditPlaylists: boolean; // プレイリストの名前の変更・削除ができるか（端末のライブラリではできない）
  hasRecent: boolean; // 「最近追加した項目」を出せるか（追加日を持つのはサーバーの曲だけ）
  tracks: Track[]; // 全部の曲（読み込んだ順）
  total: number; // サーバーにある曲の数（読み込み中は tracks より多い）
  loading: boolean;
  error: string | null;
  reload: () => void;
  playlists: Playlist[];
  offline: Record<string, string>; // 端末に保存済みの曲（曲 ID → パス）
  unsentIds: Set<string>; // 端末の曲のうち、サーバーに無いもの
  byId: Map<string, Track>;
  albums: Album[];
  albumByKey: Map<string, Album>;
  artists: Artist[];
  busy: boolean; // サーバーとのやりとり中（同時に操作させない）
  artOf: (id: string, hasCover: boolean) => string | null;
  albumArt: (album: Album) => string | null;
  tracksOfAlbum: (album: Album) => Track[];
  toQueue: (list: Track[]) => QueueItem[];
  play: (list: Track[], start?: number) => void;
  shuffle: (list: Track[]) => void;
  queueNext: (list: Track[]) => void;
  queueLast: (list: Track[]) => void;
  createPlaylist: (name: string, trackIds?: string[]) => Promise<Playlist | null>;
  addToPlaylist: (playlist: Playlist, ids: string[]) => Promise<void>;
  savePlaylistOrder: (playlist: Playlist, ids: string[], done: string) => Promise<void>;
  removeFromPlaylist: (playlist: Playlist, ids: string[]) => Promise<void>;
  renamePlaylist: (playlist: Playlist, name: string) => Promise<boolean>;
  deletePlaylist: (playlist: Playlist) => Promise<boolean>;
  saveOffline: (id: string) => Promise<void>;
  dropOffline: (id: string) => Promise<void>;
  rescan: (id: string) => Promise<void>;
  relinkTo: (id: string, path: string) => Promise<boolean>;
  removeFromLibrary: (id: string) => Promise<boolean>;
  uploadToAlbum: (album: Album) => Promise<void>;
  importToDevice: () => Promise<number | null>; // 端末の音声ファイルを選んで、端末のライブラリに取り込む（取り込んだ数）
  api: LibraryApi;
};

const LibraryContext = createContext<Library | null>(null);

export function LibraryProvider({ baseUrl, children }: { baseUrl: string; children: ReactNode }) {
  const player = usePlayer();
  const { notify } = useToast();
  const [mode, setMode] = useState<LibraryMode>("server");
  const api: LibraryApi = useMemo(() => {
    if (mode === "device") return localApi;
    return baseUrl ? serverApi(baseUrl) : demoApi;
  }, [baseUrl, mode]);
  const onServer = mode === "server";
  const isDemo = onServer && !baseUrl;

  const [tracks, setTracks] = useState<Track[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0); // 増えると、曲とプレイリストを読み直す
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [offline, setOffline] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [serverHashes, setServerHashes] = useState<Set<string> | null>(null);
  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  // 曲を全部読む（参照先が変わったとき・読み直すとき）。読んだページから順に出し、古い応答は捨てる
  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    fetchAllTracks(
      (offset, limit) => api.listTracks("", limit, offset),
      PAGE_SIZE,
      () => !live,
      (loaded) => {
        if (!live) return;
        setTracks(loaded.items.map(toTrack));
        setTotal(loaded.total);
      },
    )
      .then((page) => {
        if (!live || page === null) return;
        setTracks(page.items.map(toTrack));
        setTotal(page.total);
      })
      .catch((e: unknown) => {
        if (!live) return;
        setTracks([]);
        setTotal(0);
        setError(String(e));
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [api, reloadKey]);

  // プレイリストを読む。読み終わるまでは空にしておく（前の参照先のプレイリストが残って見えないように）
  useEffect(() => {
    let live = true;
    setPlaylists([]);
    api
      .listPlaylists()
      .then((items) => {
        if (live) setPlaylists(items);
      })
      .catch((e: unknown) => {
        if (live) notify(`プレイリストを読めませんでした：${String(e)}`, { tone: "error" });
      });
    return () => {
      live = false;
    };
  }, [api, reloadKey, notify]);

  // 端末に保存済みの曲を読む（Tauri の外では読めないので、空のまま）
  const refreshOffline = useCallback(async () => {
    try {
      setOffline(await offlineFiles());
    } catch {
      setOffline({});
    }
  }, []);
  useEffect(() => {
    void refreshOffline();
  }, [refreshOffline]);

  // 端末のライブラリで「未アップロード」の印を付けるため、サーバーの曲の内容のハッシュを読む（接続先が無ければ読まない）
  useEffect(() => {
    if (mode !== "device" || !baseUrl) {
      setServerHashes(null);
      return;
    }
    let live = true;
    fetchSyncManifest(baseUrl)
      .then((m) => {
        if (live) setServerHashes(new Set(m.tracks.flatMap((t) => (t.content_hash ? [t.content_hash] : []))));
      })
      .catch(() => {
        if (live) setServerHashes(null);
      });
    return () => {
      live = false;
    };
  }, [mode, baseUrl, reloadKey]);

  // ===== まとめ直したデータ（曲が変わったときだけ作り直す） =====
  const byId = useMemo(() => new Map(tracks.map((t) => [t.id, t] as const)), [tracks]);
  const albums = useMemo(() => groupAlbums(tracks), [tracks]);
  const albumByKey = useMemo(() => new Map(albums.map((a) => [a.key, a] as const)), [albums]);
  const artists = useMemo(() => groupArtists(albums, tracks), [albums, tracks]);
  const unsentIds = useMemo(
    () => (mode === "device" ? unsentTrackIds(tracks.map((t) => t.id), serverHashes) : new Set<string>()),
    [mode, serverHashes, tracks],
  );

  // ===== ジャケットと再生 =====

  // ジャケットの URL（サーバーの曲で、ジャケットがあるときだけ。端末とデモの曲は持たない）
  const artOf = useCallback(
    (id: string, hasCover: boolean) => (baseUrl && mode === "server" && hasCover ? coverUrl(baseUrl, id) : null),
    [baseUrl, mode],
  );
  const albumArt = useCallback((album: Album) => (album.coverTrackId ? artOf(album.coverTrackId, true) : null), [artOf]);
  const tracksOfAlbum = useCallback(
    (album: Album) => album.trackIds.flatMap((id) => {
      const t = byId.get(id);
      return t ? [t] : [];
    }),
    [byId],
  );

  // 曲をプレーヤーのキューの形にする。音声の場所は、参照先と端末の保存状況で決める
  const toQueue = useCallback(
    (list: Track[]): QueueItem[] =>
      list.map((t) => ({
        id: t.id,
        title: t.title,
        artist: t.artist,
        albumArtist: t.albumArtist,
        album: t.album,
        durationSec: t.durationSec,
        art: artOf(t.id, t.hasCover),
        src: () => {
          // 端末のライブラリ：取り込んだファイルの場所を、そのまま流す
          if (mode === "device") return convertFileSrc(t.sourcePath);
          // 端末に保存済みなら、通信せずに手元のファイルを流す
          if (offline[t.id]) return convertFileSrc(offline[t.id]);
          if (baseUrl) return audioUrl(baseUrl, t.id);
          // デモ：曲の長さだけの無音を流す（再生・一時停止・シークは本物と同じに動く）
          return URL.createObjectURL(new Blob([silentWavBytes(t.durationSec || 1)], { type: "audio/wav" }));
        },
      })),
    [artOf, baseUrl, mode, offline],
  );

  const play = useCallback(
    (list: Track[], start = 0) => {
      if (list.length > 0) player.playQueue(toQueue(list), Math.max(0, Math.min(start, list.length - 1)));
    },
    [player.playQueue, toQueue],
  );
  const shuffle = useCallback((list: Track[]) => player.playShuffled(toQueue(list)), [player.playShuffled, toQueue]);
  const queueNext = useCallback(
    (list: Track[]) => {
      if (list.length === 0) return;
      player.playNext(toQueue(list));
      notify(list.length === 1 ? `「${list[0].title}」を次に再生します` : `${list.length} 曲を次に再生します`);
    },
    [player.playNext, toQueue, notify],
  );
  const queueLast = useCallback(
    (list: Track[]) => {
      if (list.length === 0) return;
      player.addToQueue(toQueue(list));
      notify(list.length === 1 ? `「${list[0].title}」をキューの最後に追加しました` : `${list.length} 曲をキューの最後に追加しました`);
    },
    [player.addToQueue, toQueue, notify],
  );

  // ===== プレイリスト =====

  // 時間のかかる操作をまとめる：同時に一つだけ。失敗したら理由を知らせる
  const run = useCallback(
    async <T,>(work: () => Promise<T>, failure: string): Promise<T | null> => {
      setBusy(true);
      try {
        return await work();
      } catch (e) {
        notify(`${failure}：${String(e)}`, { tone: "error" });
        return null;
      } finally {
        setBusy(false);
      }
    },
    [notify],
  );

  // プレイリストの曲を保存し、一覧も新しい内容にする
  const saveTracks = useCallback(
    async (plist: Playlist, trackIds: string[], done: string) => {
      const updated = await run(() => api.setPlaylistTracks(plist.id, trackIds), "変更できませんでした");
      if (!updated) return;
      setPlaylists((ps) => ps.map((p) => (p.id === updated.id ? updated : p)));
      notify(done);
    },
    [api, run, notify],
  );

  const createPlaylist = useCallback(
    async (name: string, trackIds: string[] = []) => {
      const created = await run(async () => {
        const made = await api.createPlaylist(name);
        return trackIds.length > 0 ? api.setPlaylistTracks(made.id, trackIds) : made;
      }, "作成できませんでした");
      if (!created) return null;
      setPlaylists((ps) => [...ps, created]);
      notify(
        trackIds.length > 0
          ? `プレイリスト「${created.name}」を作り、${trackIds.length} 曲を入れました`
          : `プレイリスト「${created.name}」を作りました`,
      );
      return created;
    },
    [api, run, notify],
  );

  // 曲をプレイリストの末尾に足す（入っている曲は飛ばす）
  const addToPlaylist = useCallback(
    async (plist: Playlist, ids: string[]) => {
      const next = appendTrackIds(plist.track_ids, ids);
      if (next === null) {
        notify(ids.length === 1 ? `その曲は「${plist.name}」にすでにあります` : `選んだ曲は、すべて「${plist.name}」にあります`);
        return;
      }
      const added = next.length - plist.track_ids.length;
      await saveTracks(plist, next, added === 1 ? `「${plist.name}」に追加しました` : `「${plist.name}」に ${added} 曲を追加しました`);
    },
    [saveTracks, notify],
  );

  const removeFromPlaylist = useCallback(
    async (plist: Playlist, ids: string[]) => {
      const next = withoutTrackIds(plist.track_ids, ids);
      if (next === null) return;
      const removed = plist.track_ids.length - next.length;
      await saveTracks(plist, next, removed === 1 ? `「${plist.name}」から外しました` : `「${plist.name}」から ${removed} 曲を外しました`);
    },
    [saveTracks],
  );

  const renamePlaylist = useCallback(
    async (plist: Playlist, name: string) => {
      const updated = await run(() => api.renamePlaylist(plist.id, name), "名前を変えられませんでした");
      if (!updated) return false;
      setPlaylists((ps) => ps.map((p) => (p.id === updated.id ? updated : p)));
      notify(`名前を「${updated.name}」に変えました`);
      return true;
    },
    [api, run, notify],
  );

  const deletePlaylist = useCallback(
    async (plist: Playlist) => {
      const ok = await run(async () => {
        await api.deletePlaylist(plist.id);
        return true;
      }, "削除できませんでした");
      if (!ok) return false;
      setPlaylists((ps) => ps.filter((p) => p.id !== plist.id));
      notify(`プレイリスト「${plist.name}」を削除しました（曲はライブラリに残ります）`);
      return true;
    },
    [api, run, notify],
  );

  // ===== 曲ごとの操作 =====

  const saveOffline = useCallback(
    async (id: string) => {
      if (!baseUrl) return;
      const ok = await run(async () => {
        await downloadTrack(baseUrl, id);
        await refreshOffline();
        return true;
      }, "保存できませんでした");
      if (ok) notify("端末に保存しました（通信がなくても聴けます）");
    },
    [baseUrl, run, refreshOffline, notify],
  );

  const dropOffline = useCallback(
    async (id: string) => {
      const ok = await run(async () => {
        await deleteOffline(id);
        await refreshOffline();
        return true;
      }, "消せませんでした");
      if (ok) notify("端末の保存を消しました");
    },
    [run, refreshOffline, notify],
  );

  const rescan = useCallback(
    async (id: string) => {
      const updated = await run(() => api.rescanTrack(id), "読み直せませんでした");
      if (!updated) return;
      setTracks((ts) => ts.map((t) => (t.id === id ? toTrack(updated) : t)));
      notify("タグを読み直しました");
    },
    [api, run, notify],
  );

  const relinkTo = useCallback(
    async (id: string, path: string) => {
      const updated = await run(() => api.relinkTrack(id, path), "直せませんでした");
      if (!updated) return false;
      setTracks((ts) => ts.map((t) => (t.id === id ? toTrack(updated) : t)));
      notify(`参照先を直しました：${path}`);
      return true;
    },
    [api, run, notify],
  );

  // 曲をライブラリから外す（Qi Drive のファイルは消えない）。プレイリストからも外れるので読み直す
  const removeFromLibrary = useCallback(
    async (id: string) => {
      const lists = await run(async () => {
        await api.removeTrack(id);
        return api.listPlaylists();
      }, "外せませんでした");
      if (!lists) return false;
      player.forget(id);
      setTracks((ts) => ts.filter((t) => t.id !== id));
      setTotal((n) => Math.max(0, n - 1));
      setPlaylists(lists);
      notify("ライブラリから外しました（Qi Drive のファイルは残ります）");
      return true;
    },
    [api, run, player.forget, notify],
  );

  // 開いているアルバムに、端末の音声を追加する。送り先はアルバムの曲が多く置かれている Qi Drive のフォルダ
  const uploadToAlbum = useCallback(
    async (album: Album) => {
      if (!baseUrl || busy) return;
      const folder = suggestFolder(tracksOfAlbum(album).map((t) => t.sourcePath));
      const picked = await open({ multiple: true, filters: [{ name: "音声", extensions: AUDIO_EXTENSIONS }] });
      if (picked === null) return;
      const files = Array.isArray(picked) ? picked : [picked];
      setBusy(true);
      let failed = 0;
      for (const [i, file] of files.entries()) {
        notify(`追加しています（${i + 1} / ${files.length}）…`, { sticky: true });
        try {
          await uploadFile(baseUrl, folder, file);
        } catch {
          failed += 1;
        }
      }
      setBusy(false);
      notify(
        failed === 0
          ? `${files.length} 件をアルバムに追加しました（保存先：${folder || "ルート"}）`
          : `${files.length - failed} 件を追加しました。${failed} 件は失敗しました`,
        failed === 0 ? {} : { tone: "error" },
      );
      reload();
    },
    [baseUrl, busy, tracksOfAlbum, notify, reload],
  );

  // 端末の音声ファイルを選んで、この端末のライブラリに取り込む（同じ内容は一つにまとまる）。
  // 設定の「この端末と同期」と、端末のライブラリが空のときの案内から使う
  const importToDevice = useCallback(async () => {
    if (busy) return null;
    const picked = await open({ multiple: true, filters: [{ name: "音声", extensions: AUDIO_EXTENSIONS }] });
    if (picked === null) return null;
    const files = Array.isArray(picked) ? picked : [picked];
    const imported = await run(() => importLocalFiles(files), "取り込めませんでした");
    if (!imported) return null;
    notify(`${imported.length} 件を端末のライブラリに取り込みました（同じ内容は一つにまとめます）`);
    if (mode === "device") reload();
    return imported.length;
  }, [busy, run, notify, mode, reload]);

  // 中身が変わったときだけ新しい値にする。再生の状態が変わるたびにこの部品は描き直されるが、
  // ライブラリの中身が同じなら、曲の表などは描き直さずに済む
  const value: Library = useMemo(
    () => ({
      mode,
      setMode,
      baseUrl,
      isDemo,
      onServer,
      canEditPlaylists: onServer,
      hasRecent: onServer,
      tracks,
      total,
      loading,
      error,
      reload,
      playlists,
      offline,
      unsentIds,
      byId,
      albums,
      albumByKey,
      artists,
      busy,
      artOf,
      albumArt,
      tracksOfAlbum,
      toQueue,
      play,
      shuffle,
      queueNext,
      queueLast,
      createPlaylist,
      addToPlaylist,
      savePlaylistOrder: saveTracks,
      removeFromPlaylist,
      renamePlaylist,
      deletePlaylist,
      saveOffline,
      dropOffline,
      rescan,
      relinkTo,
      removeFromLibrary,
      uploadToAlbum,
      importToDevice,
      api,
    }),
    [
      mode,
      baseUrl,
      isDemo,
      onServer,
      tracks,
      total,
      loading,
      error,
      reload,
      playlists,
      offline,
      unsentIds,
      byId,
      albums,
      albumByKey,
      artists,
      busy,
      artOf,
      albumArt,
      tracksOfAlbum,
      toQueue,
      play,
      shuffle,
      queueNext,
      queueLast,
      createPlaylist,
      addToPlaylist,
      saveTracks,
      removeFromPlaylist,
      renamePlaylist,
      deletePlaylist,
      saveOffline,
      dropOffline,
      rescan,
      relinkTo,
      removeFromLibrary,
      uploadToAlbum,
      importToDevice,
      api,
    ],
  );

  return <LibraryContext.Provider value={value}>{children}</LibraryContext.Provider>;
}

// ライブラリのデータと操作を使う（サイドバー・本文の画面・設定から）
export function useLibrary(): Library {
  const library = useContext(LibraryContext);
  if (!library) throw new Error("useLibrary は LibraryProvider の中で使ってください");
  return library;
}

// 何も流れていないときにプレーヤーの再生ボタンを押したら、今見ている画面の曲を頭から流す（各画面で呼ぶ）
export function useIdleQueue(list: Track[]): void {
  const { toQueue } = useLibrary();
  const { setIdleQueue } = usePlayer();
  useEffect(() => {
    setIdleQueue(toQueue(list));
  }, [list, toQueue, setIdleQueue]);
}
