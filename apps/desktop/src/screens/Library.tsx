// ライブラリ画面。
// Mujica API の曲一覧を表示し、音声は API 経由の URL を <audio> 要素で再生する。
// 検索は API 側で行う（検索語は少し待ってから送る）。
import { useEffect, useMemo, useRef, useState } from "react";
import "./Library.css";
import { convertFileSrc } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import {
  deleteOffline,
  downloadTrack,
  offlineFiles,
  type Playlist,
  type RelinkCandidates,
  fetchSyncManifest,
  importLocalFiles,
  listLocalTracks,
  uploadFile,
} from "../qiDrive/client";
import { albumKeyOf, planSync, uploadFolders } from "./syncPlan";
import { formatSize } from "../qiDrive/paths";
import { loadBaseUrl } from "../qiDrive/settings";
import { demoApi, localApi, serverApi, type LibraryApi } from "./libraryApi";
import { silentWavBytes } from "./silentWav";
import {
  appendTrackId,
  audioUrl,
  coverUrl,
  suggestFolder,
  fetchAllTracks,
  groupAlbums,
  moveTrackId,
  playlistNameError,
  playlistTracks,
  toTrack,
  withoutTrackId,
  type Track,
} from "./libraryData";
import { nextIndex, prevIndex, formatTime } from "./playback";

const PAGE_SIZE = 500; // 一覧 API が 1 回で返せる上限。続きは offset を進めて読む
const SEARCH_DELAY_MS = 300; // 検索語を入力してから送るまでの待ち時間

// サイドバーの項目。`pl:` の後ろはプレイリストの ID。
// 曲・アルバム・アーティストは今は同じ一覧（絞り込みは検索語で行う）。
type SourceKey = "songs" | "albums" | "artists" | `pl:${string}`;

const SOURCES: { key: SourceKey; label: string }[] = [
  { key: "songs", label: "曲" },
  { key: "albums", label: "アルバム" },
  { key: "artists", label: "アーティスト" },
];

export function Library() {
  const [baseUrl] = useState(loadBaseUrl); // Mujica API の接続先（Qi Drive 画面の設定と同じ）
  // 接続先が無ければ、端末の中だけのデモで動く
  const [mode, setMode] = useState<"server" | "device">("server"); // 参照先：Mujica のライブラリ／この端末のライブラリ
  const api: LibraryApi = useMemo(() => {
    if (mode === "device") return localApi;
    return baseUrl ? serverApi(baseUrl) : demoApi;
  }, [baseUrl, mode]);
  const demoUrl = useRef<string | null>(null); // デモの再生用に作った URL（次に作るときに捨てる）
  const [source, setSource] = useState<SourceKey>("songs");
  const [query, setQuery] = useState(""); // 入力中の検索語
  const [search, setSearch] = useState(""); // API に送る検索語（入力が止まってから）
  const [tracks, setTracks] = useState<Track[]>([]);
  const [total, setTotal] = useState(0);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [newName, setNewName] = useState(""); // 新しいプレイリストの名前
  const [targetId, setTargetId] = useState(""); // 曲を足す先のプレイリスト
  const [busy, setBusy] = useState(false); // プレイリストを保存中
  const [renameText, setRenameText] = useState(""); // 表示中のプレイリストの新しい名前
  const [confirmDelete, setConfirmDelete] = useState(false); // 削除の確認（二度押しで実行）
  const [confirmRemove, setConfirmRemove] = useState(false); // ライブラリから外す確認（二度押しで実行）
  const [relink, setRelink] = useState<{ trackId: string; result: RelinkCandidates } | null>(null); // 移動先の候補
  const [offline, setOffline] = useState<Record<string, string>>({}); // 端末に保存済みの曲（曲 ID → パス）
  const [manualPath, setManualPath] = useState(""); // 移動先のパスを手で入力する欄
  const [view, setView] = useState<"table" | "albums">("table"); // 曲の表かジャケットの一覧か
  const [albumKey, setAlbumKey] = useState<string | null>(null); // 選んだアルバム（表を絞る）
  const [reloadKey, setReloadKey] = useState(0); // 増えると、曲の一覧を読み直す
  const [notice, setNotice] = useState<string | null>(null); // 操作の結果
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null); // 再生中の曲
  const [isPlaying, setIsPlaying] = useState(false);
  const [elapsed, setElapsed] = useState(0); // 再生位置（秒）
  const [volume, setVolume] = useState(0.7);
  const audioRef = useRef<HTMLAudioElement>(null);

  // 検索語は入力が止まってから送る
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(query.trim()), SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [query]);

  // 一覧を読む（接続先か検索語が変わったとき）。古い応答は捨てる
  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    // 総数に達するまで、ページを続けて読む。読んだ分から順に表示する
    fetchAllTracks(
      (offset, limit) => api.listTracks(search, limit, offset),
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
  }, [api, search, reloadKey]);

  // プレイリストの一覧を読む（接続先が変わったとき）
  useEffect(() => {
    let live = true;
    api.listPlaylists()
      .then((items) => {
        if (live) setPlaylists(items);
      })
      .catch((e: unknown) => {
        if (live) setError(`プレイリストを読めませんでした：${String(e)}`);
      });
    return () => {
      live = false;
    };
  }, [api]);

  // 別のプレイリストや一覧に移ったら、削除の確認を取り消す
  useEffect(() => {
    setConfirmDelete(false);
  }, [source]);

  // 選ぶ曲が変わったら、ライブラリから外す確認と移動先の候補を取り消す
  useEffect(() => {
    setConfirmRemove(false);
    setRelink(null);
  }, [selectedId]);

  // 曲を足す先は、最初のプレイリストを既定にする
  useEffect(() => {
    if (targetId === "" && playlists.length > 0) setTargetId(playlists[0].id);
  }, [playlists, targetId]);

  // 参照先を切り替えたら、再生を止めて選択を外す
  useEffect(() => {
    audioRef.current?.pause();
    setPlayingId(null);
    setSelectedId(null);
  }, [mode]);

  // 開いたときに、端末に保存済みの曲を読む
  useEffect(() => {
    void refreshOffline();
  }, []);

  // 画面を閉じたら、デモ用に作った URL を捨てる
  useEffect(() => {
    return () => {
      if (demoUrl.current) URL.revokeObjectURL(demoUrl.current);
    };
  }, []);

  // 音量は音声要素に反映する
  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = volume;
  }, [volume]);

  // 表示する曲：プレイリストを選んでいれば、その並び順。それ以外は読み込んだ曲
  const playlistId = source.startsWith("pl:") ? source.slice(3) : null;
  const visible: Track[] =
    playlistId === null
      ? tracks
      : playlistTracks(tracks, playlists.find((p) => p.id === playlistId)?.track_ids ?? []);

  // 表に出す曲：アルバムを選んでいれば、そのアルバムの曲だけ
  const shown =
    albumKey === null ? visible : visible.filter((t) => `${t.albumArtist}\u0000${t.album}` === albumKey);

  const current: Track | null = tracks.find((t) => t.id === playingId) ?? null;
  const progress = current && current.durationSec > 0 ? elapsed / current.durationSec : 0;

  // 新しいプレイリストを作る
  async function createNewPlaylist() {
    const name = newName.trim();
    if (!name || busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const created = await api.createPlaylist(name);
      setPlaylists((ps) => [...ps, created]);
      setNewName("");
      setTargetId(created.id);
      setNotice(`作成しました：${created.name}`);
    } catch (e) {
      setNotice(`作成できませんでした：${String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  // プレイリストの曲を保存し、一覧の表示も更新する
  async function saveTracks(plist: Playlist, trackIds: string[], done: string) {
    setBusy(true);
    setNotice(null);
    try {
      const updated = await api.setPlaylistTracks(plist.id, trackIds);
      setPlaylists((ps) => ps.map((p) => (p.id === updated.id ? updated : p)));
      setNotice(`${done}：${plist.name}`);
    } catch (e) {
      setNotice(`変更できませんでした：${String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  // 選んだ曲を、選んだプレイリストの末尾に足す
  function addSelected() {
    const plist = playlists.find((p) => p.id === targetId);
    if (!plist || selectedId === null) return;
    const next = appendTrackId(plist.track_ids, selectedId);
    if (next === null) {
      setNotice(`その曲は「${plist.name}」にすでにあります`);
      return;
    }
    void saveTracks(plist, next, "追加しました");
  }

  // 端末に保存済みの曲を読む（Tauri の外では読めないので、空のまま）
  async function refreshOffline() {
    try {
      setOffline(await offlineFiles());
    } catch {
      setOffline({});
    }
  }

  // 選んだ曲を端末に保存する（オフラインで聴けるようにする）
  async function saveOfflineSelected() {
    if (selectedId === null || !baseUrl || busy) return;
    const id = selectedId;
    setBusy(true);
    setNotice(null);
    try {
      await downloadTrack(baseUrl, id);
      await refreshOffline();
      setNotice("端末に保存しました（通信がなくても聴けます）");
    } catch (e) {
      setNotice(`保存できませんでした：${String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  // 選んだ曲の端末の保存を消す（ライブラリや Qi Drive には影響しない）
  async function dropOfflineSelected() {
    if (selectedId === null || busy) return;
    const id = selectedId;
    setBusy(true);
    setNotice(null);
    try {
      await deleteOffline(id);
      await refreshOffline();
      setNotice("端末の保存を消しました");
    } catch (e) {
      setNotice(`消せませんでした：${String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  // 端末にだけある曲を、サーバーに送る。送り先は、そのアルバムの曲が多いサーバーのフォルダ（無ければルート）。
  // 同じ内容はサーバーが一つにまとめるので、二重にはならない。
  async function sendDeviceOnly() {
    if (!baseUrl || busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const [local, manifest] = await Promise.all([listLocalTracks(""), fetchSyncManifest(baseUrl)]);
      const plan = planSync(
        local.map((t) => t.content_hash),
        manifest.tracks.map((t) => t.content_hash),
      );
      const pending = new Set(plan.onlyDevice);
      const folders = uploadFolders(manifest.tracks);
      // 同じ内容は一度だけ送る
      const targets = local
        .filter((t) => pending.has(t.content_hash))
        .filter((t, i, all) => all.findIndex((x) => x.content_hash === t.content_hash) === i);
      let sent = 0;
      let failed = 0;
      for (const [i, track] of targets.entries()) {
        setNotice(`送っています（${i + 1} / ${targets.length}）…`);
        const folder = folders.get(albumKeyOf(track.album_artist, track.artist, track.album)) ?? "";
        try {
          await uploadFile(baseUrl, folder, track.path);
          sent += 1;
        } catch {
          failed += 1;
        }
      }
      setNotice(
        `${sent} 件を送りました${failed > 0 ? `（${failed} 件は失敗）` : ""}。送り先はアルバムごとのフォルダです。`,
      );
    } catch (e) {
      setNotice(`送れませんでした：${String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  // 端末のライブラリとサーバーの曲を、内容のハッシュで比べ、件数を表示する

  async function compareWithServer() {
    if (!baseUrl || busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const [local, manifest] = await Promise.all([listLocalTracks(""), fetchSyncManifest(baseUrl)]);
      const plan = planSync(
        local.map((t) => t.content_hash),
        manifest.tracks.map((t) => t.content_hash),
      );
      setNotice(
        `端末だけ ${plan.onlyDevice.length} 件（サーバーに送れます）・サーバーだけ ${plan.onlyServer.length} 件・両方 ${plan.shared.length} 件`,
      );
    } catch (e) {
      setNotice(`比べられませんでした：${String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  // 端末の音声ファイルを選んで、この端末のライブラリに取り込む
  async function importToDevice() {
    if (busy) return;
    const picked = await open({
      multiple: true,
      filters: [{ name: "音声", extensions: ["flac", "mp3", "m4a", "aac", "ogg", "opus", "wav", "alac"] }],
    });
    if (picked === null) return;
    const files = Array.isArray(picked) ? picked : [picked];
    setBusy(true);
    setNotice(null);
    try {
      const imported = await importLocalFiles(files);
      setNotice(`${imported.length} 件を端末のライブラリに取り込みました（同じ内容は一つにまとめます）`);
      setReloadKey((k) => k + 1);
    } catch (e) {
      setNotice(`取り込めませんでした：${String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  // 選んだアルバムに、端末の音声を追加する。送り先はアルバムの曲が多く置かれているフォルダ
  async function uploadToAlbum() {
    if (!baseUrl || busy || albumKey === null) return;
    const folder = suggestFolder(shown.map((t) => t.sourcePath));
    const picked = await open({
      multiple: true,
      filters: [{ name: "音声", extensions: ["flac", "mp3", "m4a", "aac", "ogg", "opus", "wav", "alac"] }],
    });
    if (picked === null) return;
    const files = Array.isArray(picked) ? picked : [picked];
    setBusy(true);
    setNotice(null);
    let failed = 0;
    for (const [i, file] of files.entries()) {
      setNotice(`追加中（${i + 1} / ${files.length}）…`);
      try {
        await uploadFile(baseUrl, folder, file);
      } catch {
        failed += 1;
      }
    }
    setNotice(
      failed === 0
        ? `${files.length} 件をアルバムに追加しました（保存先：${folder || "ルート"}）`
        : `${files.length - failed} 件を追加しました。${failed} 件は失敗しました`,
    );
    setBusy(false);
    setReloadKey((k) => k + 1); // 追加した曲を一覧に出す
  }

  // 選んだ曲のタグを Qi Drive から読み直す
  async function rescanSelected() {
    if (selectedId === null || busy) return;
    const id = selectedId;
    setBusy(true);
    setNotice(null);
    try {
      const updated = await api.rescanTrack(id);
      setTracks((ts) => ts.map((t) => (t.id === id ? toTrack(updated) : t)));
      setNotice("タグを読み直しました");
    } catch (e) {
      setNotice(`読み直せませんでした：${String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  // 選んだ曲の移動先の候補（同じファイル名）を探す
  async function findCandidates() {
    if (selectedId === null || busy) return;
    const id = selectedId;
    setBusy(true);
    setNotice(null);
    try {
      const result = await api.relinkCandidates(id);
      setRelink({ trackId: id, result });
      if (result.items.length === 0) setNotice("同じ名前の移動先は見つかりませんでした");
    } catch (e) {
      setNotice(`候補を探せませんでした：${String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  // 候補の場所に、曲の参照先を直す（曲 ID は変わらない）
  async function relinkTo(path: string) {
    if (!relink || busy) return;
    const id = relink.trackId;
    setBusy(true);
    setNotice(null);
    try {
      const updated = await api.relinkTrack(id, path);
      setTracks((ts) => ts.map((t) => (t.id === id ? toTrack(updated) : t)));
      setRelink(null);
      setNotice(`参照先を直しました：${path}`);
    } catch (e) {
      setNotice(`直せませんでした：${String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  // 選んだ曲をライブラリから外す（二度押しで実行）。Qi Drive のファイルは消えない
  async function removeFromLibrary() {
    if (selectedId === null || busy) return;
    if (!confirmRemove) {
      setConfirmRemove(true);
      return;
    }
    const id = selectedId;
    setBusy(true);
    setNotice(null);
    try {
      await api.removeTrack(id);
      if (playingId === id) {
        const audio = audioRef.current;
        if (audio) {
          audio.pause();
          audio.removeAttribute("src");
          audio.load();
        }
        setPlayingId(null);
        setIsPlaying(false);
        setElapsed(0);
      }
      setTracks((ts) => ts.filter((t) => t.id !== id));
      setTotal((n) => Math.max(0, n - 1));
      setSelectedId(null);
      setConfirmRemove(false);
      // プレイリストからも外れるので、読み直す
      setPlaylists(await api.listPlaylists());
      setNotice("ライブラリから外しました（Qi Drive のファイルは残ります）");
    } catch (e) {
      setNotice(`外せませんでした：${String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  // 表示中のプレイリストの名前を変える
  async function renameCurrent() {
    const plist = playlists.find((p) => p.id === playlistId);
    if (!plist || busy) return;
    const error = playlistNameError(renameText);
    if (error) {
      setNotice(error);
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const updated = await api.renamePlaylist(plist.id, renameText.trim());
      setPlaylists((ps) => ps.map((p) => (p.id === updated.id ? updated : p)));
      setRenameText("");
      setNotice(`名前を変えました：${updated.name}`);
    } catch (e) {
      setNotice(`名前を変えられませんでした：${String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  // 表示中のプレイリストを削除する。一度目は確認、二度目で実行する（曲そのものは消えない）
  async function deleteCurrent() {
    const plist = playlists.find((p) => p.id === playlistId);
    if (!plist || busy) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      await api.deletePlaylist(plist.id);
      setPlaylists((ps) => ps.filter((p) => p.id !== plist.id));
      setConfirmDelete(false);
      setSource("songs");
      setNotice(`削除しました：${plist.name}`);
    } catch (e) {
      setNotice(`削除できませんでした：${String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  // 表示中のプレイリストで、選んだ曲を 1 つ上（-1）か下（+1）に動かす
  function moveSelected(dir: -1 | 1) {
    const plist = playlists.find((p) => p.id === playlistId);
    if (!plist || selectedId === null) return;
    const next = moveTrackId(plist.track_ids, selectedId, dir);
    if (next === null) return;
    void saveTracks(plist, next, "並べ替えました");
  }

  // 表示中のプレイリストから、選んだ曲を外す
  function removeSelected() {
    const plist = playlists.find((p) => p.id === playlistId);
    if (!plist || selectedId === null) return;
    const next = withoutTrackId(plist.track_ids, selectedId);
    if (next === null) return;
    void saveTracks(plist, next, "外しました");
  }

  // 指定の曲の音声を読み込んで再生する
  function loadAndPlay(id: string) {
    const audio = audioRef.current;
    if (!audio) return;
    setPlayingId(id);
    setElapsed(0);
    const local = offline[id];
    if (mode === "device") {
      // 端末のライブラリ：取り込んだファイルの場所を、そのまま流す
      const track = tracks.find((t) => t.id === id);
      if (track) audio.src = convertFileSrc(track.sourcePath);
    } else if (local) {
      // 端末に保存済みなら、通信せずに手元のファイルを流す
      audio.src = convertFileSrc(local);
    } else if (baseUrl) {
      audio.src = audioUrl(baseUrl, id);
    } else {
      // デモ：曲の長さだけの無音を流す（再生・一時停止・シークは本物と同じに動く）
      const track = tracks.find((t) => t.id === id);
      if (demoUrl.current) URL.revokeObjectURL(demoUrl.current);
      demoUrl.current = URL.createObjectURL(
        new Blob([silentWavBytes(track?.durationSec ?? 1)], { type: "audio/wav" }),
      );
      audio.src = demoUrl.current;
    }
    audio.play().catch(() => {
      setIsPlaying(false);
      setError("再生できませんでした。接続先と曲の状態を確かめてください。");
    });
  }

  // 再生ボタン：曲が選ばれていなければ一覧の先頭から。再生中なら止める／再開する
  function togglePlay() {
    const audio = audioRef.current;
    if (!audio) return;
    if (playingId === null) {
      const first = visible[0];
      if (first) loadAndPlay(first.id);
      return;
    }
    if (audio.paused) {
      audio.play().catch(() => setError("再生できませんでした。"));
    } else {
      audio.pause();
    }
  }

  // 次の曲・前の曲（表示中の一覧の中で移動する）
  function step(dir: 1 | -1) {
    const i = visible.findIndex((t) => t.id === playingId);
    const target = dir === 1 ? nextIndex(i, visible.length) : prevIndex(i, visible.length);
    if (target === null) return;
    loadAndPlay(visible[target].id);
  }

  // 再生位置のバーをクリックしたら、そこへ飛ぶ
  function seek(ratio: number) {
    const audio = audioRef.current;
    if (!audio || !current) return;
    const at = Math.max(0, Math.min(current.durationSec, ratio * current.durationSec));
    audio.currentTime = at;
    setElapsed(at);
  }

  // 曲の終わり：一覧の次の曲へ。最後の曲なら止まる
  function onEnded() {
    const i = visible.findIndex((t) => t.id === playingId);
    const next = nextIndex(i, visible.length);
    if (next === null) {
      setIsPlaying(false);
      setElapsed(0);
    } else {
      loadAndPlay(visible[next].id);
    }
  }

  return (
    <div className="lib">
      {/* ===== 上：ライブラリの選択（曲・アルバム・アーティスト・プレイリスト）。アプリ全体のサイドバーの中には置かない ===== */}
      <nav className="lib-tabs" aria-label="ライブラリの選択">
        <button
          type="button"
          className={mode === "server" ? "lib-src on" : "lib-src"}
          onClick={() => setMode("server")}
        >
          サーバーのライブラリ
        </button>
        <button
          type="button"
          className={mode === "device" ? "lib-src on" : "lib-src"}
          onClick={() => setMode("device")}
        >
          この端末のライブラリ
        </button>
        {SOURCES.map((s) => (
          <button
            key={s.key}
            className={source === s.key ? "lib-src on" : "lib-src"}
            onClick={() => setSource(s.key)}
          >
            {s.label}
          </button>
        ))}
        {playlists.map((p) => {
          const key: SourceKey = `pl:${p.id}`;
          return (
            <button key={p.id} className={source === key ? "lib-src on" : "lib-src"} onClick={() => setSource(key)}>
              {p.name}
            </button>
          );
        })}
        <form
          className="lib-create"
          onSubmit={(e) => {
            e.preventDefault();
            void createNewPlaylist();
          }}
        >
          <input
            className="lib-create-input"
            placeholder="新しいプレイリスト"
            aria-label="新しいプレイリストの名前"
            maxLength={200}
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
          />
          <button type="submit" className="lib-create-btn" disabled={busy || !newName.trim()}>
            作成
          </button>
        </form>
      </nav>

      <section className="lib-main">
        {/* 音声の再生は、この要素が受け持つ（画面には出さない） */}
        <audio
          ref={audioRef}
          preload="none"
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
          onEnded={onEnded}
          onTimeUpdate={(e) => setElapsed(e.currentTarget.currentTime)}
          onError={() => {
            setIsPlaying(false);
            setError("音声を読み込めませんでした（Qi Drive 上のファイルが移動・削除された可能性があります）。");
          }}
        />

        {/* ===== 上：再生コントロールと今の曲 ===== */}
        <div className="lib-transport">
          <div className="lib-btns">
            <button className="lib-btn" onClick={() => step(-1)} aria-label="前の曲" title="前の曲">
              ⏮
            </button>
            <button className="lib-btn big" onClick={togglePlay} aria-label={isPlaying ? "一時停止" : "再生"} title={isPlaying ? "一時停止" : "再生"}>
              {isPlaying ? "❚❚" : "▶"}
            </button>
            <button className="lib-btn" onClick={() => step(1)} aria-label="次の曲" title="次の曲">
              ⏭
            </button>
          </div>

          <div className="lib-now">
            <div className="lib-now-title">{current ? current.title : "再生していません"}</div>
            <div
              className="lib-bar"
              role="slider"
              aria-label="再生位置"
              aria-valuemin={0}
              aria-valuemax={current?.durationSec ?? 0}
              aria-valuenow={Math.floor(elapsed)}
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                seek((e.clientX - r.left) / r.width);
              }}
            >
              <div className="lib-bar-fill" style={{ width: `${progress * 100}%` }} />
            </div>
            <div className="lib-now-sub">
              {current ? `${current.artist} — ${current.album}` : "曲をクリックして再生"}
            </div>
          </div>

          <div className="lib-time">
            {current ? `${formatTime(elapsed)} / ${formatTime(current.durationSec)}` : "0:00"}
          </div>

          <label className="lib-vol">
            <span aria-hidden="true">🔈</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={volume}
              onChange={(e) => setVolume(Number(e.target.value))}
              aria-label="音量"
            />
          </label>

          <input
            className="lib-search"
            placeholder="検索"
            aria-label="曲を検索"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        {!baseUrl && (
          <p className="lib-notice" role="status">
            デモの表示です。接続先を設定すると実際のライブラリを使います（デモの変更はサーバーに届きません）。
          </p>
        )}
        {error && <p className="lib-error" role="alert">{error}</p>}
        {notice && <p className="lib-notice" role="status">{notice}</p>}

        {/* 選んだ曲の操作：プレイリストへの追加・外す */}
        {playlists.length > 0 && (
          <div className="lib-actions">
            {playlistId === null ? (
              <>
                <label className="lib-actions-label">
                  プレイリストに追加
                  <select
                    className="lib-select"
                    value={targetId}
                    onChange={(e) => setTargetId(e.target.value)}
                    aria-label="曲を足すプレイリスト"
                  >
                    {playlists.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  className="lib-create-btn"
                  disabled={busy || selectedId === null || targetId === ""}
                  onClick={addSelected}
                >
                  選んだ曲を追加
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="lib-create-btn"
                  disabled={busy || selectedId === null}
                  onClick={removeSelected}
                >
                  選んだ曲を外す
                </button>
                <button
                  type="button"
                  className="lib-create-btn"
                  aria-label="選んだ曲を上へ"
                  disabled={busy || selectedId === null}
                  onClick={() => moveSelected(-1)}
                >
                  ↑ 上へ
                </button>
                <button
                  type="button"
                  className="lib-create-btn"
                  aria-label="選んだ曲を下へ"
                  disabled={busy || selectedId === null}
                  onClick={() => moveSelected(1)}
                >
                  ↓ 下へ
                </button>
                <form
                  className="lib-rename"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void renameCurrent();
                  }}
                >
                  <input
                    className="lib-create-input"
                    placeholder="新しい名前"
                    aria-label="プレイリストの新しい名前"
                    maxLength={200}
                    value={renameText}
                    onChange={(e) => setRenameText(e.target.value)}
                  />
                  <button type="submit" className="lib-create-btn" disabled={busy || !renameText.trim()}>
                    名前を変える
                  </button>
                </form>
                <button type="button" className="lib-create-btn" disabled={busy} onClick={deleteCurrent}>
                  {confirmDelete ? "本当に削除する" : "プレイリストを削除"}
                </button>
              </>
            )}
          </div>
        )}

        {/* 選んだ曲をライブラリから外す（Qi Drive のファイルは消えない） */}
        {mode === "device" && (
          <div className="lib-actions">
            <button type="button" className="lib-create-btn" disabled={busy} onClick={importToDevice}>
              端末の音声を取り込む
            </button>
            <button type="button" className="lib-create-btn" disabled={busy || !baseUrl} onClick={compareWithServer}>
              サーバーと比べる
            </button>
            <button type="button" className="lib-create-btn" disabled={busy || !baseUrl} onClick={sendDeviceOnly}>
              端末だけの曲をサーバーに送る
            </button>
          </div>
        )}
        <div className="lib-actions">
          <button type="button" className="lib-create-btn" disabled={busy || selectedId === null} onClick={rescanSelected}>
            タグを読み直す
          </button>
          <button
            type="button"
            className="lib-create-btn"
            disabled={busy || !baseUrl || mode === "device" || selectedId === null || offline[selectedId ?? ""] !== undefined}
            onClick={saveOfflineSelected}
          >
            端末に保存
          </button>
          <button
            type="button"
            className="lib-create-btn"
            disabled={busy || selectedId === null || offline[selectedId ?? ""] === undefined}
            onClick={dropOfflineSelected}
          >
            端末の保存を消す
          </button>
          <button type="button" className="lib-create-btn" disabled={busy || selectedId === null} onClick={findCandidates}>
            移動先を探す
          </button>
          <button
            type="button"
            className="lib-create-btn"
            disabled={busy || selectedId === null}
            onClick={removeFromLibrary}
          >
            {confirmRemove ? "本当にライブラリから外す" : "選んだ曲をライブラリから外す"}
          </button>
        </div>

        {relink && (
          <div className="lib-relink">
            <div className="lib-relink-head">
              移動先の候補（同じファイル名）{relink.result.truncated ? "・多すぎるため一部のみ" : ""}
            </div>
            <form
              className="lib-relink-manual"
              onSubmit={(e) => {
                e.preventDefault();
                void relinkTo(manualPath.trim());
              }}
            >
              <input
                className="lib-create-input"
                placeholder="候補に無い移動先のパス（例：音楽/夏/海.flac）"
                aria-label="移動先のパスを手で入力"
                value={manualPath}
                onChange={(e) => setManualPath(e.target.value)}
              />
              <button type="submit" className="lib-create-btn" disabled={busy || !manualPath.trim()}>
                このパスに直す
              </button>
            </form>
            <ul className="lib-relink-list">
              {relink.result.items.map((c) => (
                <li key={c.path} className="lib-relink-item">
                  <span className="lib-relink-path">{c.path}</span>
                  <span className="lib-relink-meta">
                    {formatSize(c.size)}
                    {c.size_matches ? "・サイズ一致" : ""}
                    {c.already_registered ? "・登録済み" : ""}
                  </span>
                  <button type="button" className="lib-create-btn" disabled={busy} onClick={() => relinkTo(c.path)}>
                    ここに直す
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* 表示の切り替え：曲の表／ジャケットの一覧（アルバムを選んでいれば、その絞りを解除できる） */}
        <div className="lib-actions">
          <button
            type="button"
            className={view === "table" && albumKey === null ? "lib-create-btn on" : "lib-create-btn"}
            onClick={() => {
              setView("table");
              setAlbumKey(null);
            }}
          >
            表
          </button>
          <button
            type="button"
            className={view === "albums" && albumKey === null ? "lib-create-btn on" : "lib-create-btn"}
            onClick={() => {
              setView("albums");
              setAlbumKey(null);
            }}
          >
            ジャケット
          </button>
          {albumKey !== null && baseUrl && mode === "server" && (
            <button type="button" className="lib-create-btn" disabled={busy} onClick={uploadToAlbum}>
              このアルバムに音声を追加（保存先：{suggestFolder(shown.map((t) => t.sourcePath)) || "ルート"}）
            </button>
          )}
          {albumKey !== null && (
            <button type="button" className="lib-create-btn" onClick={() => setAlbumKey(null)}>
              アルバムの絞りを解除
            </button>
          )}
        </div>

        {/* ===== 下：曲の一覧 ===== */}
        <div className="lib-table-wrap">
          {view === "albums" && albumKey === null ? (
            <div className="lib-albums">
              {groupAlbums(visible).map((album) => (
                <button
                  key={album.key}
                  type="button"
                  className="lib-album"
                  onClick={() => {
                    setAlbumKey(album.key);
                    setView("table");
                  }}
                >
                  <div className="lib-album-cover">
                    {album.coverTrackId && baseUrl ? (
                      <img src={coverUrl(baseUrl, album.coverTrackId)} alt="" loading="lazy" />
                    ) : (
                      <span aria-hidden="true">♪</span>
                    )}
                  </div>
                  <div className="lib-album-title">{album.title}</div>
                  <div className="lib-album-sub">
                    {album.artist} ・ {album.trackIds.length} 曲
                  </div>
                </button>
              ))}
              {visible.length === 0 && <p className="lib-empty">該当する曲がありません</p>}
            </div>
          ) : (
            <table className="lib-table">
              <thead>
                <tr>
                  <th className="c-num">#</th>
                  <th>曲名</th>
                  <th>アーティスト</th>
                  <th>アルバム</th>
                  <th>ジャンル</th>
                  <th className="c-time">時間</th>
                </tr>
              </thead>
              <tbody>
                {loading && tracks.length === 0 && (
                  <tr>
                    <td colSpan={6} className="lib-empty">読み込み中…</td>
                  </tr>
                )}
                {!loading && shown.length === 0 && (
                  <tr>
                    <td colSpan={6} className="lib-empty">
                      {playlistId !== null
                        ? "このプレイリストに表示できる曲がありません"
                        : search
                          ? "該当する曲がありません"
                          : "ライブラリに曲がありません。Qi Drive から登録してください。"}
                    </td>
                  </tr>
                )}
                {shown.map((t, i) => {
                  const playing = t.id === playingId;
                  return (
                    <tr
                      key={t.id}
                      className={[playing && "playing", selectedId === t.id && "selected"].filter(Boolean).join(" ")}
                      onClick={() => {
                        setSelectedId(t.id);
                        loadAndPlay(t.id);
                      }}
                    >
                      <td className="c-num">{playing ? (isPlaying ? "♪" : "‖") : i + 1}</td>
                      <td className="c-title">
                        {offline[t.id] && (
                          <span className="lib-offline" title="端末に保存済み（オフラインで聴けます）">● </span>
                        )}
                        {t.missing && (
                          <span className="lib-missing" title="Qi Drive に見つかりません（参照切れ）">⚠ </span>
                        )}
                        {t.title}
                      </td>
                      <td>{t.artist}</td>
                      <td>{t.album}</td>
                      <td>{t.genre}</td>
                      <td className="c-time">{formatTime(t.durationSec)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        <div className="lib-foot">
          {`${visible.length} 曲（ライブラリ全体 ${total} 曲）${loading ? "・読み込み中…" : ""}・音量 ${Math.round(volume * 100)}%`}
        </div>
      </section>
    </div>
  );
}
