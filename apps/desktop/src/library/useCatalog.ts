import { isTauri } from "@tauri-apps/api/core";
import { t } from "../i18n";
import { confirm } from "@tauri-apps/plugin-dialog";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  createLocalPlaylist, deleteLocalPlaylist, importFromServer, listLocalPlaylists, listLocalTracks,
  renameLocalPlaylist, setLocalPlaylistTracks, uploadFile,
} from "../qiDrive/client";
import { demoApi, serverApi } from "../screens/libraryApi";
import { fetchAllTracks, sortByOrder, suggestFolder } from "../screens/libraryData";
import { albumKeyOf } from "../screens/syncPlan";
import { makeCatalog, type DeviceLibrary, type LibraryPlaylist, type ServerLibrary } from "./catalog";
import { loadPending, mergeEdit, recordEdit, savePending, type PendingMap } from "./pendingEdits";
import { describeError } from "../qiDrive/errors";
import { IS_PWA } from "../pwa";

const emptyDevice: DeviceLibrary = { tracks: [], playlists: [] };
const cacheKey = (url: string) => `mujica.catalog.${url}`;
// この端末に覚えておく、プレイリストの並び順（サーバーに保存できなかったときだけ使う）
const orderKey = (url: string) => `mujica.playlistOrder.${url}`;

function loadOrder(url: string): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(orderKey(url)) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

function saveOrder(url: string, ids: string[]): void {
  try {
    if (ids.length === 0) localStorage.removeItem(orderKey(url));
    else localStorage.setItem(orderKey(url), JSON.stringify(ids));
  } catch {
    // 保存できなければ、この回の表示だけの並びになる
  }
}

function cachedServer(url: string): ServerLibrary | null {
  if (!url) return null;
  try {
    const data = JSON.parse(localStorage.getItem(cacheKey(url)) ?? "null") as ServerLibrary | null;
    return data && Array.isArray(data.tracks) && Array.isArray(data.playlists) ? data : null;
  } catch {
    return null;
  }
}

export function useCatalog(baseUrl: string, revision: number, reload: () => void) {
  const demo = !isTauri() && !baseUrl;
  const useDeviceLibrary = !demo && !IS_PWA;
  const remoteApi = useMemo(() => demo ? demoApi : baseUrl ? serverApi(baseUrl) : null, [baseUrl, demo]);
  const [remote, setRemote] = useState(() => ({
    api: remoteApi, data: cachedServer(baseUrl), revision: -1, connected: false, status: remoteApi ? "loading" : "idle", error: null as string | null,
  }));
  const [device, setDevice] = useState({ data: emptyDevice, loading: useDeviceLibrary, revision: -1, error: null as string | null });

  useEffect(() => {
    if (!remoteApi) return;
    let live = true;
    setRemote((r) => r.api === remoteApi
      ? { ...r, status: "loading", error: null }
      : { api: remoteApi, data: cachedServer(baseUrl), revision: -1, connected: false, status: "loading", error: null });
    Promise.all([
      fetchAllTracks((offset, limit) => remoteApi.listTracks("", limit, offset), 500, () => !live),
      remoteApi.listPlaylists(),
    ]).then(([page, playlists]) => {
      if (!live || !page) return;
      const data = { tracks: page.items, playlists };
      setRemote({ api: remoteApi, data, revision, connected: true, status: "ready", error: null });
      if (baseUrl) {
        try {
          // 音源は保存せず、オフラインでも一覧と保存済みの曲を見つけるために使う。
          localStorage.setItem(cacheKey(baseUrl), JSON.stringify(data));
        } catch { /* 空き容量が無ければ、今回読み込んだ一覧だけを使う。 */ }
      }
    }).catch((error: unknown) => {
      if (live) setRemote((r) => ({ ...r, revision, connected: false, status: "failed", error: describeError(String(error)) }));
    });
    return () => { live = false; };
  }, [baseUrl, remoteApi, revision]);

  useEffect(() => {
    if (!useDeviceLibrary) return;
    let live = true;
    setDevice((current) => ({ ...current, loading: true, error: null }));
    Promise.all([listLocalTracks(""), listLocalPlaylists()])
      .then(([tracks, playlists]) => {
        if (live) setDevice({ data: { tracks, playlists }, loading: false, revision, error: null });
      })
      .catch((error: unknown) => {
        if (live) setDevice((current) => ({ ...current, loading: false, revision, error: describeError(String(error)) }));
      });
    return () => { live = false; };
  }, [useDeviceLibrary, revision]);

  const sameServer = remote.api === remoteApi;
  const online = sameServer && remote.connected;
  const server = remoteApi && sameServer ? remote.data : null;
  const local = useDeviceLibrary ? device.data : emptyDevice;
  const catalog = useMemo(() => makeCatalog(server, local, online, demo), [server, local, online, demo]);
  // 並び順：サーバーに保存できたときはサーバーの並びが正。保存できなかったときだけ、この端末に覚えた並びを上に当てる
  const [savedOrder, setSavedOrder] = useState(() => loadOrder(baseUrl));
  useEffect(() => setSavedOrder(loadOrder(baseUrl)), [baseUrl]);
  // サーバーにつながっていない間にした、プレイリストの曲の変更（つながったら送る）。画面にはすぐ反映する
  const [pending, setPending] = useState<PendingMap>(() => loadPending(baseUrl));
  useEffect(() => setPending(loadPending(baseUrl)), [baseUrl]);
  const [synced, setSynced] = useState<{ text: string } | null>(null); // 溜めていた変更を送った結果の知らせ（画面が通知に出す。同じ文でも毎回の知らせになるよう、オブジェクトで持つ）
  function commitPending(next: PendingMap) {
    setPending(next);
    savePending(baseUrl, next);
  }
  // 未送信の変更を重ねた一覧に、並び順（サーバーの並び。保存できなかったときだけ、端末に覚えた並び）を当てて、画面に出す
  const playlists = useMemo(() => {
    const withPending = catalog.playlists.map((p) => {
      const edit = p.scope === "server" ? pending[p.original.id] : undefined;
      if (!edit) return p;
      // 画面の曲 ID にそろえて、変更後の並びを見せる（未送信の印つき）
      return { ...p, pending: true, track_ids: [...new Set(edit.desired.map((id) => catalog.byId.get(id)?.track.id ?? id))] };
    });
    return sortByOrder(withPending, savedOrder);
  }, [catalog, pending, savedOrder]);

  const writing = useRef(false);
  const loading = (!!remoteApi && (!sameServer || remote.revision !== revision)) || (useDeviceLibrary && device.revision !== revision);

  // 同じ並びを元に二つの更新を送ると、後から送った方が先の更新を上書きする。
  // サーバーのプレイリストの一覧を書き換えて、控え（オフラインでも一覧を出すための保存）にも書く
  function putServerPlaylists(update: (list: ServerLibrary["playlists"]) => ServerLibrary["playlists"]) {
    setRemote((r) => {
      if (r.api !== remoteApi || !r.data) return r;
      const data = { ...r.data, playlists: update(r.data.playlists) };
      if (baseUrl) {
        try {
          localStorage.setItem(cacheKey(baseUrl), JSON.stringify(data));
        } catch { /* 空き容量が無ければ、画面の一覧だけを更新する */ }
      }
      return { ...r, data };
    });
  }

  // プレイリストだけを読み直す（数 KB）。プレイリストを変えたあとに、全曲（数千曲・数回の通信）まで読み直すと、
  // 変更が画面に出るまで数秒かかり、そのあいだ次の操作もできなかった。読み直せなかったときだけ、全体を読み直す
  function refreshPlaylists() {
    const refreshes: Promise<void>[] = [];
    if (remoteApi && (demo || online)) {
      refreshes.push(remoteApi.listPlaylists().then((list) => putServerPlaylists(() => list)).catch(() => reload()));
    }
    if (useDeviceLibrary) {
      refreshes.push(listLocalPlaylists()
        .then((list) => setDevice((d) => ({ ...d, data: { ...d.data, playlists: list } })))
        .catch(() => reload()));
    }
    return Promise.all(refreshes);
  }

  async function writePlaylist<T>(run: () => Promise<T>): Promise<T> {
    if (writing.current || loading) throw new Error(t("err.libraryBusy"));
    writing.current = true;
    try {
      return await run();
    } finally {
      writing.current = false;
    }
  }

  // 保存先の ID に変換する。送信や取り込みが必要な場合は、全件を確認してから始める。
  async function targetIds(scope: LibraryPlaylist["scope"], ids: string[], original?: LibraryPlaylist) {
    if (scope === "demo") return ids;
    const existing = new Map<string, string[]>();
    for (const id of original?.original.track_ids ?? []) {
      const shownId = catalog.byId.get(id)?.track.id ?? id;
      existing.set(shownId, [...(existing.get(shownId) ?? []), id]);
    }
    const transfers = new Map<string, () => Promise<string>>();
    const resolved = ids.map((id) => {
      const preserved = existing.get(id);
      if (preserved) return preserved;
      const entry = catalog.byId.get(id);
      if (scope === "server") {
        if (entry?.server) return entry.server.id;
        if (!entry?.device) throw new Error(t("err.noTrackToAdd"));
        const track = entry.device;
        const key = albumKeyOf(track.album_artist, track.artist, track.album);
        const folder = suggestFolder((server?.tracks ?? [])
          .filter((t) => albumKeyOf(t.album_artist ?? null, t.artist, t.album) === key)
          .map((t) => t.source_path));
        transfers.set(id, async () => (await uploadFile(baseUrl, folder, track.path)).id);
      } else {
        if (entry?.device) return entry.device.id;
        const track = entry?.server;
        const hash = track?.content_hash;
        if (!track || !hash || !online || track.source_missing) {
          throw new Error(t("err.cantImport"));
        }
        transfers.set(id, async () => (await importFromServer(baseUrl, track.id, hash)).id);
      }
      return { id };
    });
    if (transfers.size === 0) return resolved.flatMap((id) => typeof id === "string" || Array.isArray(id) ? id : []);
    const upload = scope === "server";
    const accepted = await confirm(
      t(upload ? "confirm.upload" : "confirm.import", { count: transfers.size }),
      { title: t(upload ? "confirm.titleUpload" : "confirm.titleImport"), kind: "info" },
    );
    if (!accepted) throw new Error(t("err.cancelled"));
    const moved = new Map<string, string>();
    for (const [id, run] of transfers) {
      try {
        moved.set(id, await run());
      } catch (error) {
        // 途中まで取り込めた曲も一覧へ反映する。
        reload();
        throw error;
      }
    }
    reload(); // 曲を送った・取り込んだので、曲の一覧そのものが変わった。全体を読み直す
    return resolved.flatMap((id) => typeof id === "string" || Array.isArray(id) ? id : moved.get(id.id)!);
  }

  // 名前の変更・削除は、サーバーにつながっているときだけ（曲の変更は、つながっていなくても溜められる）
  function checkConnected(p: LibraryPlaylist) {
    if (!p.connected) throw new Error(t("err.reconnect"));
  }

  function forTrack(id: string) {
    const entry = catalog.byId.get(id);
    if (!remoteApi || !entry || (!demo && (!online || !entry.server))) {
      throw new Error(t("err.noServerEdit"));
    }
    return { api: remoteApi, id: entry.server?.id ?? id };
  }

  const api = {
    // 接続できるときは共有リスト、端末だけで使っているときは端末のリストを作る。
    createPlaylist(name: string, ids: string[] = []) {
      return writePlaylist(async () => {
        if (IS_PWA && !online) throw new Error(t("err.noServer"));
        const scope = demo ? "demo" : online && baseUrl ? "server" : "device";
        const converted = await targetIds(scope, ids);
        try {
          // 作れたら、読み直しを待たずに、すぐ一覧に足す（サイドバーに出て、そのページもすぐ開ける）
          if (scope === "device") {
            const created = await createLocalPlaylist(name, converted);
            setDevice((d) => ({ ...d, data: { ...d.data, playlists: [...d.data.playlists, created] } }));
            return catalog.display(created, scope, `device:${created.id}`);
          }
          if (!remoteApi) throw new Error(t("err.noServer"));
          const created = await remoteApi.createPlaylist(name, converted);
          putServerPlaylists((list) => [...list.filter((x) => x.id !== created.id), created]);
          return catalog.display(created, scope);
        } finally {
          refreshPlaylists(); // サーバーが決めた並び・中身に合わせる（裏で行う）
        }
      });
    },
    setPlaylistTracks(p: LibraryPlaylist, ids: string[]) {
      return writePlaylist(async () => {
        // サーバーのプレイリストで、つながっていないとき：変更を溜めておき、つながったら送る
        // （送るのに、アップロードが要る曲＝この端末だけの曲は、つながっていないと追加できない）
        if (p.scope === "server" && !online) {
          const serverIds = [...new Set(ids.map((id) => {
            const serverId = catalog.byId.get(id)?.server?.id;
            if (!serverId) throw new Error(t("err.noServerSongs"));
            return serverId;
          }))];
          commitPending(recordEdit(pending, p.original.id, p.original.track_ids, serverIds));
          return;
        }
        const converted = await targetIds(p.scope, ids, p);
        try {
          if (p.scope === "device") {
            await setLocalPlaylistTracks(p.original.id, converted);
          } else {
            if (!remoteApi) throw new Error(t("err.noServer"));
            await remoteApi.setPlaylistTracks(p.original.id, converted);
            // 最新の並びを送ったので、溜めていた変更は要らない
            if (pending[p.original.id]) {
              const rest = { ...pending };
              delete rest[p.original.id];
              commitPending(rest);
            }
          }
        } finally {
          await refreshPlaylists();
        }
      });
    },
    // サーバー（とデモ）のプレイリストの並び順を保存する。ids は画面に出ているプレイリストの ID を、上から順に並べたもの。
    // 端末だけのプレイリストは並べ替えの対象外（作った順のまま、サーバーのものの下に並ぶ）。
    // サーバーに保存できないとき（古いサーバーで並び順の API が無い・通信できない）も、並べ替え自体は止めず、この端末に並びを覚える
    reorderPlaylists(ids: string[]) {
      return writePlaylist(async () => {
        const originals = ids.map((id) => {
          const p = catalog.playlists.find((x) => x.id === id);
          if (!p || p.scope === "device") throw new Error(t("err.noReorder"));
          return p.original.id;
        });
        let remember = ids; // 保存できなかったときに、この端末に覚える並び
        try {
          if (!remoteApi || (!demo && !online)) throw new Error(t("err.noSave"));
          await remoteApi.reorderPlaylists(originals);
          remember = []; // サーバーに保存できた：サーバーの並びが正なので、端末の覚えは消す
        } catch {
          // 並びは端末に覚えて、そのまま使えるようにする
        }
        saveOrder(baseUrl, remember);
        setSavedOrder(remember);
        await refreshPlaylists();
      });
    },
    renamePlaylist(p: LibraryPlaylist, name: string) {
      return writePlaylist(async () => {
        checkConnected(p);
        if (p.scope === "device") await renameLocalPlaylist(p.original.id, name);
        else await remoteApi!.renamePlaylist(p.original.id, name);
        refreshPlaylists();
      });
    },
    deletePlaylist(p: LibraryPlaylist) {
      return writePlaylist(async () => {
        checkConnected(p);
        if (p.scope === "device") await deleteLocalPlaylist(p.original.id);
        else await remoteApi!.deletePlaylist(p.original.id);
        refreshPlaylists();
      });
    },
    async removeTrack(id: string) {
      const target = forTrack(id);
      await target.api.removeTrack(target.id);
      reload();
    },
    async rescanTrack(id: string) {
      const target = forTrack(id);
      await target.api.rescanTrack(target.id);
      reload();
    },
    relinkCandidates(id: string) {
      const target = forTrack(id);
      return target.api.relinkCandidates(target.id);
    },
    async relinkTrack(id: string, path: string) {
      const target = forTrack(id);
      await target.api.relinkTrack(target.id, path);
      reload();
    },
  };

  // サーバーにつながったら、溜めていた変更を、サーバーの最新のプレイリストに当てて送る
  const flushing = useRef(false);
  useEffect(() => {
    if (!online || !remoteApi || !server || loading || flushing.current) return;
    const entries = Object.entries(pending);
    if (entries.length === 0) return;
    flushing.current = true;
    const known = new Set(server.tracks.map((t) => t.id)); // サーバーで消された曲は、送らない
    void (async () => {
      const rest = { ...pending };
      let sent = 0;
      let failed = 0;
      for (const [id, edit] of entries) {
        const current = server.playlists.find((x) => x.id === id);
        if (!current) {
          delete rest[id]; // サーバーで消されたプレイリスト：変更は捨てる
          continue;
        }
        const merged = mergeEdit(edit, current.track_ids).filter((trackId) => known.has(trackId));
        try {
          if (merged.length !== current.track_ids.length || merged.some((x, i) => x !== current.track_ids[i])) {
            await remoteApi.setPlaylistTracks(id, merged);
            sent += 1;
          }
          delete rest[id];
        } catch {
          failed += 1; // 送れなかったものは残して、次につながったときにやり直す
        }
      }
      // 1 件でも片づいたときだけ、記録を更新する（失敗だけが残ったときに更新すると、効果が再実行されて、無限に再試行してしまう）
      if (Object.keys(rest).length !== entries.length) commitPending(rest);
      if (sent > 0) refreshPlaylists();
      if (sent > 0 || failed > 0) {
        setSynced({
          text: failed > 0 ? t("sync.failed", { failed }) : t("sync.sent", { sent }),
        });
      }
    })().finally(() => {
      flushing.current = false;
    });
  }, [online, remoteApi, server, loading, pending]);

  return {
    ...catalog, playlists, api, demo, online, synced,
    loading,
    serverError: sameServer ? remote.error : null,
    deviceError: useDeviceLibrary ? device.error : null,
  };
}
