// ライブラリ画面。
// Mujica API（または端末・デモ）の曲を一覧にし、行をクリックするとその曲から再生する。
// 再生そのものは画面の外のプレーヤー（PlayerContext）が受け持つので、別の画面に移っても音は止まらない。
// 同じカタログを使い、検索と絞り込みは画面で行う。
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, DragEvent, MouseEvent } from "react";
import "./Library.css";
import { convertFileSrc } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import {
  deleteOffline,
  downloadTrack,
  offlineFiles,
  type RelinkCandidates,
  uploadFile,
} from "../qiDrive/client";
import { AUDIO_EXTENSIONS, formatSize } from "../qiDrive/paths";
import type { LibraryPlaylist } from "../library/catalog";
import { useLibrary, startTrackDrag, TRACKS_LABEL_MIME, TRACKS_MIME, type View } from "../library/LibraryContext";
import { createPortal } from "react-dom";
import { silentWavBytes } from "./silentWav";
import {
  appendTrackId,
  appendTrackIds,
  audioUrl,
  coverUrl,
  suggestFolder,
  groupAlbums,
  groupArtists,
  groupGenres,
  moveTrackId,
  moveTrackIdTo,
  nextSort,
  playlistNameError,
  playlistTracks,
  rangeIds,
  sortTracks,
  toTrack,
  withoutTrackId,
  withoutTrackIds,
  type Sort,
  type SortKey,
  type Track,
} from "./libraryData";
import { formatTime } from "./playback";
import { usePlayer, type QueueItem } from "../player/PlayerContext";
import { TrackMenu, type MenuEntry } from "./TrackMenu";
import { Home } from "./Home";
import { genreHue } from "./genreStyle";
import type { ViewOptions } from "../App";
import { loadRecent, pushRecent, saveRecent } from "./homeData";
import { TrackInfo } from "./TrackInfo";
import { ServerUnreachable } from "./ServerUnreachable";
import {
  BackIcon,
  ChevronRightIcon,
  DownloadedIcon,
  EqIcon,
  MoreIcon,
  NoteIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  SearchIcon,
  WarningIcon,
} from "../icons";

const SEARCH_DELAY_MS = 300; // 検索語を入力してから送るまでの待ち時間
const NOTICE_MS = 4000; // 操作の結果を出しておく時間
const ROW_STEP = 300; // 曲の表を一度に描く行数（数千曲でも重くならないよう、スクロールに合わせて足していく）

// 表示する一覧（サイドバーで選ぶ）。`pl:` の後ろはプレイリストの ID。
type SourceKey = View;

// ジャンルの無い曲をまとめた項目の表示名
const NO_GENRE = "（ジャンルなし）";

// 曲の長さの合計を「1時間 5分」「31分」のように表す
function formatTotal(sec: number): string {
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}分`;
  return `${Math.floor(min / 60)}時間 ${min % 60}分`;
}

type Props = {
  active: boolean; // いま表示されているか（隠れているあいだは、キー操作を受け取らない）
  baseUrl: string; // Mujica API の接続先（設定画面で保存したもの。変わったら読み直す）
  view: View; // 見ている一覧（サイドバーで選ぶ）
  detail: { album: string | null; artist: string | null; genre: string | null }; // 開いているアルバム・アーティスト・ジャンル（見ているページの一部。戻る・進むで復元できるよう、App が持つ）
  onView: (view: View, options?: ViewOptions) => void; // 一覧や詳細を移る（アルバムを開く・プレイリストを消したときなど）
  searchSlot: HTMLElement | null; // 検索欄を置く場所（上部のバーの右）
  reveal: { id: string; n: number } | null; // この曲の場所を見せてほしい（プレーヤーの曲名を押したとき）
  onOpenSettings: () => void;
  onOpenQiDrive: () => void;
  onOpenDeviceSync: () => void;
};

export function Library({ active, baseUrl, view, detail, onView, searchSlot, reveal, onOpenSettings, onOpenQiDrive, onOpenDeviceSync }: Props) {
  const player = usePlayer();
  const { tracks: catalog, byId, playlists, api, demo, online, loading, serverError, deviceError, reload } = useLibrary();
  const error = serverError ?? deviceError;
  const source: SourceKey = view;
  const setSource = onView;
  const albumKey = detail.album; // アルバムの一覧で開いているアルバム
  const artistKey = detail.artist; // アーティストの一覧で開いているアーティスト
  const genreKey = detail.genre; // ジャンルの一覧で開いているジャンル
  // 詳細を開く・閉じる（履歴に残るので、戻るで元の一覧に戻れる）
  const setAlbumKey = (key: string | null) => onView(source, { detail: { album: key } });
  const setArtistKey = (key: string | null) => onView(source, { detail: { artist: key } });
  const setGenreKey = (key: string | null) => onView(source, { detail: { genre: key } });
  const [recent, setRecent] = useState<string[]>(() => loadRecent("unified").length ? loadRecent("unified") : [...loadRecent("server"), ...loadRecent("device")]); // 最近聴いた曲（新しい順）。ホームに使う
  const [sort, setSort] = useState<Sort>(null); // 曲の表の並べ替え（「曲」の一覧だけ。null は元の並び）
  const [query, setQuery] = useState(""); // 入力中の検索語
  const [search, setSearch] = useState(""); // 表示に使う検索語（入力が止まってから）
  const [offlineOnly, setOfflineOnly] = useState(false);
  const [renaming, setRenaming] = useState(false); // 表示中のプレイリストの名前を変更中か
  const [renameText, setRenameText] = useState(""); // 表示中のプレイリストの新しい名前
  const [confirmDelete, setConfirmDelete] = useState(false); // 削除の確認（二度押しで実行）
  const [busy, setBusy] = useState(false); // サーバーとのやりとり中（同時に操作させない）
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null); // 開いている曲のメニュー
  const [confirmRemove, setConfirmRemove] = useState(false); // ライブラリから外す確認（二度押しで実行）
  const [relink, setRelink] = useState<{ track: Track; result: RelinkCandidates } | null>(null); // 移動先の候補
  const [manualPath, setManualPath] = useState(""); // 移動先のパスを手で入力する欄
  const [offline, setOffline] = useState<Record<string, string>>({}); // 端末に保存済みの曲（曲 ID → パス）
  const [notice, setNotice] = useState<string | null>(null); // 操作の結果（少しすると消える）
  const [flashId, setFlashId] = useState<string | null>(null); // 場所を見せた曲（少しのあいだ光らせる）
  const pendingReveal = useRef<string | null>(null); // 一覧を切り替えてから見せる曲
  const searchRef = useRef<HTMLInputElement>(null);
  const [rowLimit, setRowLimit] = useState(ROW_STEP); // 曲の表で描く行数
  // プレイリストの行をドラッグで並べ替えているとき：動かしている曲と、落とす先（その曲の前か後ろ）
  const [dragIds, setDragIds] = useState<string[]>([]); // ドラッグしている曲（選んだ曲をまとめて動かすこともある）
  // ⌘ / Shift を押しながらのクリックで選んだ曲（まとめて操作する）。anchor は Shift での範囲選択の起点
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const anchorRef = useRef<string | null>(null);
  const [picker, setPicker] = useState<{ x: number; y: number } | null>(null); // 選んだ曲を足すプレイリストの選択肢
  const [dropAt, setDropAt] = useState<{ id: string; after: boolean } | null>(null);
  const [info, setInfo] = useState<Track | null>(null); // 「曲の情報」で見ている曲
  // 表の下端の目印（見えてきたら続きを描く）。ref ではなく state に持つ：
  // ホームなど、表が無い画面から曲の一覧へ移ったときに、目印が現れたことを知って、見張りを作れるようにするため
  const [moreEl, setMoreEl] = useState<HTMLTableRowElement | null>(null);

  // 検索語は入力が止まってから送る
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(query.trim()), SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [query]);

  // 別の一覧に移ったら、途中の確認や入力を取り消す
  useEffect(() => {
    setConfirmDelete(false);
    setRenaming(false);
  }, [source]);

  // 曲を聴き始めたら、「最近聴いた曲」に足して残す（ホームの「続きから」「最近聴いたアルバム」に使う）
  const currentId = player.current?.id ?? null;
  const playingId = currentId ? (byId.get(currentId)?.track.id ?? currentId) : null;
  useEffect(() => {
    if (!playingId) return;
    setRecent((cur) => {
      const next = pushRecent(cur, playingId);
      if (next !== cur) saveRecent("unified", next);
      return next;
    });
  }, [playingId]);

  // ホームで検索語を入れたら、結果が見える「曲」の一覧へ移る
  useEffect(() => {
    if (source === "home" && search) setSource("songs");
  }, [source, search, setSource]);

  // ホームの「アルバムを開く」：アルバムの一覧へ移り、そのアルバムを開く
  function openAlbumFromHome(key: string) {
    setSource("albums", { detail: { album: key } });
  }

  useEffect(() => {
    setRelink(null);
    setInfo(null);
    setMenu(null);
  }, [baseUrl]);

  // 開いたときに端末に保存済みの音声を読む。
  useEffect(() => {
    void refreshOffline();
  }, []);

  const localPaths = useMemo(() => {
    const paths = new Map<string, string>();
    for (const [id, path] of Object.entries(offline)) {
      const entry = byId.get(id);
      if (entry?.server) paths.set(entry.track.id, path);
    }
    for (const entry of catalog) {
      if (entry.device) paths.set(entry.track.id, entry.device.path);
    }
    return paths;
  }, [catalog, byId, offline]);
  const playable = useCallback(
    (track: Track) => demo || localPaths.has(track.id) || (online && !track.missing),
    [demo, localPaths, online],
  );
  const tracks = useMemo(() => catalog.map(({ track }) => toTrack(track)), [catalog]);
  const recentIds = useMemo(
    () => [...new Set(recent.map((id) => byId.get(id)?.track.id ?? id))],
    [recent, byId],
  );
  // 操作の結果は、少しすると消す
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // 表示する曲：プレイリストを選んでいれば、その並び順。それ以外は読み込んだ曲
  const playlistId = source.startsWith("pl:") ? source.slice(3) : null;
  const playlist = playlists.find((p) => p.id === playlistId) ?? null;
  const filterAvailable = !demo && source !== "home" && !source.startsWith("pl:");
  const visible: Track[] = useMemo(() => {
    const list = playlist ? playlistTracks(tracks, playlist.track_ids) : source.startsWith("pl:") ? [] : tracks;
    const needle = search.normalize("NFKC").toLocaleLowerCase();
    return list.filter((track) =>
      (!filterAvailable || !offlineOnly || localPaths.has(track.id))
      && (!needle || [track.title, track.artist, track.albumArtist, track.album, track.genre]
        .some((text) => text.normalize("NFKC").toLocaleLowerCase().includes(needle))),
    );
  }, [tracks, playlist, source, search, filterAvailable, offlineOnly, localPaths]);
  const albums = useMemo(() => groupAlbums(visible), [visible]);
  const album = albums.find((a) => a.key === albumKey) ?? null;
  const unsentIds = useMemo(
    () => new Set(online && baseUrl ? catalog.filter((entry) => entry.device && !entry.server).map((entry) => entry.track.id) : []),
    [baseUrl, catalog, online],
  );

  // 表に出す曲：アルバムを開いていれば、そのアルバムの曲だけ
  // 並べ替えは「曲」の一覧だけ（プレイリストは並び順に意味があり、アルバムは収録順が自然なため）
  const sortable = source === "songs";
  const artists = useMemo(() => (source === "artists" ? groupArtists(visible) : []), [source, visible]);
  const genres = useMemo(() => (source === "genres" ? groupGenres(visible) : []), [source, visible]);
  const shown: Track[] = useMemo(() => {
    if (album !== null) return visible.filter((t) => `${t.albumArtist}\u0000${t.album}` === album.key);
    if (source === "artists" && artistKey !== null) return visible.filter((t) => t.albumArtist === artistKey);
    if (source === "genres" && genreKey !== null) return visible.filter((t) => t.genre === genreKey);
    return sortable ? sortTracks(visible, sort) : visible;
  }, [visible, album, source, artistKey, genreKey, sortable, sort]);
  const shownIds = useMemo(() => shown.map((t) => t.id), [shown]);
  // 一覧（タイル）を出すか：アルバム・アーティスト・ジャンルで、どれも開いていないとき
  const gridKind: "home" | "albums" | "artists" | "genres" | null =
    source === "home"
      ? "home"
      : source === "albums" && album === null
      ? "albums"
      : source === "artists" && artistKey === null
        ? "artists"
        : source === "genres" && genreKey === null
          ? "genres"
          : null;
  const showGrid = gridKind !== null;
  const gridCount = gridKind === "artists" ? artists.length : gridKind === "genres" ? genres.length : albums.length;
  // サーバーから読めず、端末にも控えが無くて、見せるものが何も無い状態（初めて開いたときにつながらない、など）
  const noServerAndNothing = !!serverError && !loading && !search && (showGrid ? gridCount === 0 : shown.length === 0);
  // 曲の行に小さなジャケットを出すか（ジャケットはサーバーにだけある。アルバムを開いているときは見出しにあるので出さない）

  // ジャケットの URL（サーバーの曲で、ジャケットがあるときだけ）
  const artOf = useCallback(
    (id: string, hasCover: boolean) => {
      const server = byId.get(id)?.server;
      return baseUrl && online && hasCover && server ? coverUrl(baseUrl, server.id) : null;
    },
    [baseUrl, byId, online],
  );

  // 曲をプレーヤーのキューの形にする。音声の場所は、参照先と端末の保存状況で決める
  const toQueue = useCallback(
    (list: Track[]): QueueItem[] =>
      list.filter(playable).map((t) => ({
        id: t.id,
        title: t.title,
        artist: t.artist,
        album: t.album,
        durationSec: t.durationSec,
        art: artOf(t.id, t.hasCover),
        src: () => {
          const path = localPaths.get(t.id);
          if (path) return convertFileSrc(path);
          const server = byId.get(t.id)?.server;
          if (server) return audioUrl(baseUrl, server.id);
          // デモ：曲の長さだけの無音を流す（再生・一時停止・シークは本物と同じに動く）
          return URL.createObjectURL(new Blob([silentWavBytes(t.durationSec || 1)], { type: "audio/wav" }));
        },
      })),
    [artOf, baseUrl, byId, localPaths, playable],
  );

  // 何も流れていないときにプレーヤーの再生ボタンを押したら、今見ている一覧の頭から流す
  useEffect(() => {
    player.setIdleQueue(toQueue(shown));
  }, [player.setIdleQueue, toQueue, shown]);

  // 一覧の i 番目から再生する（同じ曲を選び直したときも、頭から流し直す）
  function playFrom(list: Track[], i: number) {
    const track = list[i];
    if (!track) return;
    if (!playable(track)) {
      setNotice("この曲は現在再生できません。サーバーへの接続とファイルの場所を確認してください。");
      return;
    }
    player.playQueue(toQueue(list), list.slice(0, i).filter(playable).length);
  }

  function playFirst(list: Track[]) {
    const index = list.findIndex(playable);
    if (index >= 0) playFrom(list, index);
    else setNotice("現在再生できる曲がありません");
  }

  // 曲の行までスクロールし、少しのあいだ光らせる。行が無ければ何もしない（false を返す）
  function scrollToRow(id: string): boolean {
    const row = document.querySelector<HTMLElement>(`tr[data-id="${CSS.escape(id)}"]`);
    if (!row) return false;
    // 近ければなめらかに、遠ければ（画面 2 つ分より先なら）一気に動かす（長い距離のなめらかなスクロールは待たされるため）
    const far = Math.abs(row.getBoundingClientRect().top - window.innerHeight / 2) > window.innerHeight * 2;
    row.scrollIntoView({ block: "center", behavior: far ? "auto" : "smooth" });
    setFlashId(id);
    window.setTimeout(() => setFlashId((f) => (f === id ? null : f)), 1600);
    return true;
  }

  // 一覧の種類・検索・参照先が変わったら、選択を外す
  useEffect(() => {
    setSelected(new Set());
    setPicker(null);
    anchorRef.current = null;
  }, [source, search, offlineOnly, albumKey, baseUrl]);

  // 表から消えた曲（ライブラリから外したなど）は、選択からも外す
  useEffect(() => {
    setSelected((cur) => {
      if (cur.size === 0) return cur;
      const keep = new Set([...cur].filter((id) => shownIds.includes(id)));
      return keep.size === cur.size ? cur : keep;
    });
  }, [shownIds]);

  // 一覧の種類・検索・並べ替えが変わったら、描く行数を最初に戻す
  // （曲の情報を読み直したときなどには戻さない。戻すとスクロールの位置が飛んでしまうため）
  useEffect(() => {
    setRowLimit(ROW_STEP);
  }, [source, search, sort, albumKey, offlineOnly, baseUrl]);

  // 表の下端の目印が見えてきたら（少し手前から）、続きの行を描く
  useEffect(() => {
    if (!moreEl) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setRowLimit((n) => n + ROW_STEP);
      },
      { root: moreEl.closest(".content"), rootMargin: "800px 0px" },
    );
    observer.observe(moreEl);
    return () => observer.disconnect();
  }, [moreEl, rowLimit, shown.length]);

  // プレーヤーの曲名が押されたら、その曲を見せる。今の一覧に無ければ、検索を消して「曲」の一覧で探す
  useEffect(() => {
    if (!reveal) return;
    pendingReveal.current = reveal.id;
    if (shown.some((t) => t.id === reveal.id) && !showGrid) return;
    setQuery("");
    setSearch("");
    setSource("songs");
    // 合図（reveal）が変わったときだけ動かす。一覧が変わるたびには動かさない
  }, [reveal]);

  // 探していた曲が表に出たら、その行まで描いてからスクロールする
  useEffect(() => {
    const id = pendingReveal.current;
    if (id === null || showGrid) return;
    const at = shown.findIndex((t) => t.id === id);
    if (at < 0) return;
    if (at >= rowLimit) {
      setRowLimit(at + ROW_STEP);
      return;
    }
    pendingReveal.current = null;
    // 表が描かれてから動かす
    window.requestAnimationFrame(() => scrollToRow(id));
  }, [reveal, shown, showGrid, rowLimit]);

  // Esc で選択を外す（メニューなどが開いていれば、そちらが先に閉じる）
  useEffect(() => {
    if (!active || selected.size === 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // ほかの部品（メニューや小さな窓）がこの Esc で閉じたときは、選択はそのままにする。
      // どの部品が先に Esc を受け取るかは登録の順で変わるので、Esc の処理が全部終わってから確かめる
      window.setTimeout(() => {
        if (!e.defaultPrevented) clearSelection();
      }, 0);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, selected.size]);

  // ⌘A（Windows は Ctrl+A）で、表の曲をすべて選ぶ（Web ページの「画面の文字を全部選ぶ」ではなく、音楽アプリの全選択）
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.key === "a" || e.key === "A") || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el?.closest("input, textarea, select") || el?.isContentEditable) return; // 入力欄では、文字の全選択のまま
      if (document.querySelector("[aria-modal='true']")) return;
      e.preventDefault();
      if (!showGrid) setSelected(new Set(shownIds));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, showGrid, shownIds]);

  // 「/」か ⌘F（Windows は Ctrl+F）で検索欄へ（隠れているあいだは受け取らない）
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing = el?.closest("input, textarea, select") || el?.isContentEditable;
      const find = (e.key === "f" || e.key === "F") && (e.metaKey || e.ctrlKey);
      if (!find && (e.key !== "/" || typing)) return;
      if (document.querySelector("[aria-modal='true']")) return; // 小さな窓が開いているあいだは移らない
      e.preventDefault();
      searchRef.current?.focus();
      searchRef.current?.select();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active]);

  // ===== プレイリスト =====

  // プレイリストの曲を保存し、一覧の表示も更新する
  async function saveTracks(plist: LibraryPlaylist, trackIds: string[], done: string) {
    if (busy || loading || !plist.writable) return;
    setBusy(true);
    try {
      await api.setPlaylistTracks(plist, trackIds);
      setNotice(done);
    } catch (e) {
      setNotice(`変更できませんでした：${String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  // 曲を、プレイリストの末尾に足す
  function addTo(plist: LibraryPlaylist, id: string) {
    const next = appendTrackId(plist.track_ids, id);
    if (next === null) {
      setNotice(`その曲は「${plist.name}」にすでにあります`);
      return;
    }
    void saveTracks(plist, next, `「${plist.name}」に追加しました`);
  }

  // 表示中のプレイリストで、曲を 1 つ上（-1）か下（+1）に動かす
  function moveInPlaylist(id: string, dir: -1 | 1) {
    if (!playlist) return;
    const next = moveTrackId(playlist.track_ids, id, dir);
    if (next === null) return;
    void saveTracks(playlist, next, "並べ替えました");
  }

  // ===== ドラッグ =====
  // 曲の行はどの一覧でもドラッグできる。プレイリストのタブに落とすと、そのプレイリストに追加する。
  // プレイリストを見ているときは、行の間に落とすと並べ替える。
  const draggable = !busy;

  function endDrag() {
    setDragIds([]);
    setDropAt(null);
  }

  // 行に入ったとき・上を動いているあいだ：行の上半分なら前、下半分なら後ろに落とす
  // （並べ替えはプレイリストの中で、1 曲だけ動かしているとき）
  function dragOverRow(e: DragEvent<HTMLTableRowElement>, id: string) {
    if (dragIds.length !== 1 || playlist === null) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const r = e.currentTarget.getBoundingClientRect();
    const after = e.clientY > r.top + r.height / 2;
    if (dropAt?.id !== id || dropAt.after !== after) setDropAt({ id, after });
  }

  // 落としたら、新しい並びを保存する
  function dropOnRow(e: DragEvent<HTMLTableRowElement>) {
    e.preventDefault();
    if (playlist && dragIds.length === 1 && dropAt !== null) {
      const next = moveTrackIdTo(playlist.track_ids, dragIds[0], dropAt.id, dropAt.after);
      if (next !== null) void saveTracks(playlist, next, "並べ替えました");
    }
    endDrag();
  }

  // ===== まとめての操作（⌘ / Shift を押しながらのクリックで選んだ曲） =====

  // 選んだ曲（表の並びの順）
  const selectedIds = useMemo(() => shownIds.filter((id) => selected.has(id)), [shownIds, selected]);

  function clearSelection() {
    setSelected(new Set());
    setPicker(null);
  }

  // 行のクリック：⌘ なら選ぶ／外す、Shift なら起点からここまでを選ぶ、何も押していなければその 1 曲だけを選ぶ。
  // 再生はダブルクリック（か Enter、行頭の再生ボタン）。曲の一覧の定番の操作（Apple Music・Spotify・foobar2000 など）に合わせている
  function clickRow(e: MouseEvent, id: string) {
    if (e.metaKey || e.ctrlKey) {
      setSelected((cur) => {
        const next = new Set(cur);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
      anchorRef.current = id;
      return;
    }
    if (e.shiftKey) {
      setSelected(new Set(rangeIds(shownIds, anchorRef.current ?? id, id)));
      return;
    }
    setSelected(new Set([id]));
    setPicker(null);
    anchorRef.current = id;
  }

  // 行頭の再生ボタン：再生中の曲なら一時停止／再開、そうでなければその曲から流す
  function playButton(e: MouseEvent, id: string, i: number) {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return; // 修飾キー付きは、行の選択として扱う（行のクリックへ渡す）
    e.stopPropagation();
    if (playingId === id) player.toggle();
    else playFrom(shown, i);
  }

  // 複数の曲を、プレイリストの末尾に足す（入っている曲は飛ばす）
  function addManyTo(plist: LibraryPlaylist, ids: string[]) {
    if (ids.length === 1) {
      addTo(plist, ids[0]);
      return;
    }
    const next = appendTrackIds(plist.track_ids, ids);
    if (next === null) {
      setNotice(`選んだ曲は、すべて「${plist.name}」にあります`);
      return;
    }
    void saveTracks(plist, next, `「${plist.name}」に ${next.length - plist.track_ids.length} 曲を追加しました`);
  }

  // 選んだ曲を、表示中のプレイリストから外す
  function removeSelectedFromPlaylist() {
    if (!playlist) return;
    const next = withoutTrackIds(playlist.track_ids, selectedIds);
    if (next === null) return;
    void saveTracks(playlist, next, `「${playlist.name}」から ${playlist.track_ids.length - next.length} 曲を外しました`);
    clearSelection();
  }

  // 選んだ曲を再生キューへ（next が真なら次に再生、偽ならキューの最後）
  function queueSelected(next: boolean) {
    const items = toQueue(shown.filter((t) => selected.has(t.id)));
    if (!items.length) {
      setNotice("選んだ曲は現在再生できません");
      return;
    }
    if (next) player.playNext(items);
    else player.addToQueue(items);
    setNotice(next ? `${items.length} 曲を次に再生します` : `${items.length} 曲をキューの最後に追加しました`);
    clearSelection();
  }

  // 表示中のプレイリストから、曲を外す（曲そのものはライブラリに残る）
  function removeFromPlaylist(id: string) {
    if (!playlist) return;
    const next = withoutTrackId(playlist.track_ids, id);
    if (next === null) return;
    void saveTracks(playlist, next, `「${playlist.name}」から外しました`);
  }

  // 表示中のプレイリストの名前を変える
  async function renameCurrent() {
    if (!playlist || busy) return;
    if (renameText.trim() === playlist.name) {
      setRenaming(false);
      return;
    }
    const problem = playlistNameError(renameText);
    if (problem) {
      setNotice(problem);
      return;
    }
    setBusy(true);
    try {
      await api.renamePlaylist(playlist, renameText.trim());
      setRenaming(false);
      setNotice(`名前を「${renameText.trim()}」に変えました`);
    } catch (e) {
      setNotice(`名前を変えられませんでした：${String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  // 表示中のプレイリストを削除する。一度目は確認、二度目で実行する（曲そのものは消えない）
  async function deleteCurrent() {
    if (!playlist || busy) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setBusy(true);
    try {
      await api.deletePlaylist(playlist);
      setSource("songs", { replace: true }); // 消したプレイリストのページが、戻る先に残らないよう置き換える
      setNotice(`プレイリスト「${playlist.name}」を削除しました`);
    } catch (e) {
      setNotice(`削除できませんでした：${String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  // ===== 曲ごとの操作 =====

  // 端末に保存済みの曲を読む（Tauri の外では読めないので、空のまま）
  async function refreshOffline() {
    try {
      setOffline(await offlineFiles());
    } catch {
      setOffline({});
    }
  }

  // 曲を端末に保存する（オフラインで聴けるようにする）
  async function saveOffline(id: string) {
    if (!baseUrl || busy) return;
    setBusy(true);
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

  // 曲の端末の保存を消す（ライブラリや Qi Drive には影響しない）
  async function dropOffline(id: string) {
    if (busy) return;
    setBusy(true);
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

  // 曲のタグを Qi Drive から読み直す
  async function rescan(id: string) {
    if (busy) return;
    setBusy(true);
    try {
      await api.rescanTrack(id);
      setNotice("タグを読み直しました");
    } catch (e) {
      setNotice(`読み直せませんでした：${String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  // 曲の移動先の候補（同じファイル名）を探す
  async function findCandidates(track: Track) {
    if (busy) return;
    setBusy(true);
    try {
      const result = await api.relinkCandidates(track.id);
      setManualPath("");
      setRelink({ track, result });
    } catch (e) {
      setNotice(`候補を探せませんでした：${String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  // 候補の場所に、曲の参照先を直す（曲 ID は変わらない）
  async function relinkTo(path: string) {
    if (!relink || busy) return;
    const id = relink.track.id;
    setBusy(true);
    try {
      await api.relinkTrack(id, path);
      setRelink(null);
      setNotice(`参照先を直しました：${path}`);
    } catch (e) {
      setNotice(`直せませんでした：${String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  // 曲をライブラリから外す（メニューで二度押しして実行）。Qi Drive のファイルは消えない
  async function removeFromLibrary(id: string) {
    if (busy) return;
    setBusy(true);
    try {
      await api.removeTrack(id);
      player.forget(id);
      setNotice("ライブラリから外しました（Qi Drive のファイルは残ります）");
    } catch (e) {
      setNotice(`外せませんでした：${String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  // 開いているアルバムに、端末の音声を追加する。送り先はアルバムの曲が多く置かれているフォルダ
  async function uploadToAlbum() {
    if (!baseUrl || busy || album === null) return;
    const folder = albumFolder;
    const picked = await open({ multiple: true, filters: [{ name: "音声", extensions: AUDIO_EXTENSIONS }] });
    if (picked === null) return;
    const files = Array.isArray(picked) ? picked : [picked];
    setBusy(true);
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
    reload(); // 追加した曲を一覧に出す
  }

  // ===== 曲のメニュー =====

  const closeMenu = useCallback(() => {
    setMenu(null);
    setConfirmRemove(false);
  }, []);

  // 別の画面に移ったら、開いていたメニューを閉じる（戻ったときに古い位置に残らないように）
  useEffect(() => {
    if (!active) closeMenu();
  }, [active, closeMenu]);

  // 「…」ボタンや右クリックで、その曲のメニューを開く
  function openMenu(e: MouseEvent, id: string) {
    e.preventDefault();
    e.stopPropagation();
    // 「…」ボタンなら、ボタンの左下に開く。右クリックなら、押した位置に開く
    const button = (e.target as HTMLElement).closest("button");
    if (button) {
      const r = button.getBoundingClientRect();
      setMenu({ id, x: r.right - 220, y: r.bottom + 4 });
    } else {
      setMenu({ id, x: e.clientX, y: e.clientY });
    }
    setConfirmRemove(false);
  }

  // 曲のメニューの項目（参照先や、プレイリストを見ているかで変わる）
  function menuEntries(track: Track): MenuEntry[] {
    const entries: MenuEntry[] = [];
    const add = (entry: MenuEntry) => {
      // 区切り線は、直前が区切り線のときは足さない（2 本続かないように）
      if (entry.kind === "divider" && entries[entries.length - 1]?.kind === "divider") return;
      entries.push(entry);
    };
    // 最後に区切り線が残っていたら外して返す
    const done = () => (entries[entries.length - 1]?.kind === "divider" ? entries.slice(0, -1) : entries);

    // 再生キューへの追加（どの一覧・参照先でも使える）
    add({
      kind: "item",
      label: "次に再生",
      disabled: !playable(track),
      onSelect: () => {
        player.playNext(toQueue([track]));
        setNotice(`「${track.title}」を次に再生します`);
      },
    });
    add({
      kind: "item",
      label: "キューの最後に追加",
      disabled: !playable(track),
      onSelect: () => {
        player.addToQueue(toQueue([track]));
        setNotice(`「${track.title}」をキューの最後に追加しました`);
      },
    });
    add({ kind: "divider" });

    if (playlist !== null) {
      const i = playlist.track_ids.indexOf(track.id);
      add({ kind: "item", label: "上へ移動", disabled: busy || !playlist.writable || i <= 0, onSelect: () => moveInPlaylist(track.id, -1) });
      add({
        kind: "item",
        label: "下へ移動",
        disabled: busy || !playlist.writable || i < 0 || i >= playlist.track_ids.length - 1,
        onSelect: () => moveInPlaylist(track.id, 1),
      });
      add({ kind: "item", label: "このプレイリストから外す", disabled: busy || !playlist.writable, onSelect: () => removeFromPlaylist(track.id) });
    } else if (playlists.length > 0) {
      add({ kind: "heading", label: "プレイリストに追加" });
      for (const p of playlists) {
        const already = p.track_ids.includes(track.id);
        add({
          kind: "item",
          label: already ? `${p.name}（追加済み）`
            : p.scope === "server" && unsentIds.has(track.id) ? `${p.name}（アップロードして追加）` : p.name,
          disabled: busy || !p.writable || already,
          onSelect: () => addTo(p, track.id),
        });
      }
    }

    add({ kind: "divider" });
    add({ kind: "item", label: "曲の情報", onSelect: () => setInfo(track) });

    // ここから下はサーバーの曲だけの操作（端末のライブラリでは使えない）
    const server = byId.get(track.id)?.server;
    if (!demo && !server) return done();
    add({ kind: "divider" });
    if (server && offline[server.id]) {
      add({ kind: "item", label: "端末の保存を消す", disabled: busy, onSelect: () => void dropOffline(server.id) });
    } else if (server && online && !localPaths.has(track.id)) {
      add({ kind: "item", label: "端末に保存（オフライン用）", disabled: busy, onSelect: () => void saveOffline(server.id) });
    }
    if (!demo && !online) return done();
    add({ kind: "item", label: "タグを読み直す", disabled: busy, onSelect: () => void rescan(track.id) });
    add({
      kind: "item",
      label: track.missing ? "移動先を探す（ファイルが見つかりません）" : "移動先を探す",
      disabled: busy,
      onSelect: () => void findCandidates(track),
    });
    add({ kind: "divider" });
    add({
      kind: "item",
      label: confirmRemove ? "もう一度押して外す" : "ライブラリから外す",
      danger: true,
      disabled: busy,
      keepOpen: !confirmRemove,
      onSelect: () => {
        if (!confirmRemove) {
          setConfirmRemove(true);
          return;
        }
        void removeFromLibrary(track.id);
      },
    });
    return done();
  }

  const menuTrack = menu ? (tracks.find((t) => t.id === menu.id) ?? null) : null;
  const albumFolder = suggestFolder(shown.flatMap((t) => {
    const server = byId.get(t.id)?.server;
    return server ? [server.source_path] : [];
  }));
  const shownSec = shown.reduce((sum, t) => sum + t.durationSec, 0);

  // 表の見出しのセル。「曲」の一覧では押すと並べ替える（昇順 → 降順 → 元の並び）
  function headCell(key: SortKey, label: string, className: string) {
    if (!sortable) return <th className={className}>{label}</th>;
    const on = sort?.key === key ? sort.dir : null;
    return (
      <th className={className} aria-sort={on === "asc" ? "ascending" : on === "desc" ? "descending" : "none"}>
        <button type="button" className={on ? "th-sort on" : "th-sort"} onClick={() => setSort((s) => nextSort(s, key))}>
          {label}
          {on && <ChevronRightIcon className={on === "asc" ? "sort-ind up" : "sort-ind down"} />}
        </button>
      </th>
    );
  }

  // 一覧が空のときに出す文言
  function emptyText(): { title: string; body: string } {
    if (search) return { title: "見つかりませんでした", body: `「${search}」に当てはまる曲はありません。` };
    if (!playlist && source.startsWith("pl:")) return { title: "プレイリストが見つかりません", body: "サイドバーから別のプレイリストを選んでください。" };
    if (playlist) return { title: "まだ曲がありません", body: "曲やアルバムを、サイドバーのこのプレイリストへドラッグするか、曲の「…」メニューから追加できます。" };
    if (filterAvailable && offlineOnly)
      return { title: "オフラインで聴ける曲がありません", body: "曲のメニューから端末に保存すると、ここに表示されます。" };
    if (!baseUrl && !demo)
      return { title: "ライブラリに曲がありません", body: "端末の音声を取り込むか、設定でサーバーに接続できます。" };
    return { title: "ライブラリに曲がありません", body: "Qi Drive のフォルダを選んで、曲を登録しましょう。" };
  }

  return (
    <div className="lib">
      {/* 検索欄は、上部のバーの右に置く（ライブラリを見ているときだけ） */}
      {active &&
        searchSlot &&
        createPortal(
          <label className="lib-search">
            <SearchIcon />
            <input
              ref={searchRef}
              type="search"
              placeholder="曲・アーティスト・アルバムを検索"
              aria-label="曲を検索"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>,
          searchSlot,
        )}

      {/* オフラインの絞り込み：一覧のページだけに出す（アルバムなどの中では、ノイズなので出さない）。ただし、オンのままなら、解除できるよう出し続ける */}
      {filterAvailable && (offlineOnly || (album === null && artistKey === null && genreKey === null)) && (
        <div className="lib-filter">
          <button type="button" className="btn" aria-pressed={offlineOnly} onClick={() => setOfflineOnly(!offlineOnly)}>
            <DownloadedIcon />
            オフラインで聴ける
          </button>
        </div>
      )}
      {demo && <div className="banner" role="status">デモの曲を表示しています</div>}
      {/* 控え（キャッシュ）も無く、表示するものが何も無いときは、小さなバナーではなく、大きな案内（下の ServerUnreachable）を出す */}
      {serverError && !noServerAndNothing && (
        <div className="banner" role="status">
          <span>サーバーから読み込めません。端末にある曲は聴けます。</span>
          <button type="button" className="link" disabled={loading} onClick={reload}>もう一度読み込む</button>
          <button type="button" className="link" onClick={onOpenSettings}>接続設定</button>
        </div>
      )}
      {deviceError && (
        <div className="banner danger" role="alert">
          <WarningIcon />
          <span>端末のライブラリを読み込めませんでした。</span>
          <button type="button" className="link" disabled={loading} onClick={reload}>もう一度読み込む</button>
        </div>
      )}

      {/* ===== 見出し：プレイリストやアルバムを開いているとき ===== */}
      {playlist && (
        <header className="lib-head">
          <div
            className="lib-head-art pl"
            aria-hidden="true"
            draggable={shownIds.length > 0}
            onDragStart={(e) => startTrackDrag(e, shownIds, playlist?.name ?? "")}
            title="サイドバーのプレイリストへドラッグすると、まとめて追加できます"
          >
            <NoteIcon />
          </div>
          <div className="lib-head-info">
            <div className="lib-head-kind">プレイリスト</div>
            {renaming ? (
              <form
                className="lib-rename"
                onSubmit={(e) => {
                  e.preventDefault();
                  void renameCurrent();
                }}
              >
                <input
                  autoFocus
                  aria-label="プレイリストの新しい名前"
                  maxLength={200}
                  value={renameText}
                  onChange={(e) => setRenameText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setRenaming(false);
                  }}
                />
                <button type="submit" className="btn primary" disabled={busy || !renameText.trim()}>
                  保存
                </button>
                <button type="button" className="btn" onClick={() => setRenaming(false)}>
                  やめる
                </button>
              </form>
            ) : (
              <h2 className="lib-head-title">{playlist.name}</h2>
            )}
            <div className="lib-head-sub">
              {shown.length} 曲{shown.length > 0 && ` ・ ${formatTotal(shownSec)}`}
              {playlist.pending && " ・ サーバーに未送信の変更あり（つながると送ります）"}
            </div>
          </div>
          <div className="lib-head-actions">
            <button type="button" className="btn primary" disabled={!shown.some(playable)} onClick={() => playFirst(shown)}>
              <PlayIcon />
              再生
            </button>
            {playlist.connected && !renaming && (
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => {
                  setRenameText(playlist.name);
                  setRenaming(true);
                }}
              >
                名前を変更
              </button>
            )}
            {playlist.connected && (
              <button
                type="button"
                className={confirmDelete ? "btn danger" : "btn"}
                disabled={busy}
                onClick={deleteCurrent}
                onBlur={() => setConfirmDelete(false)}
              >
                {confirmDelete ? "もう一度押すと削除" : "削除"}
              </button>
            )}
          </div>
        </header>
      )}

      {album && (
        <header className="lib-head">
          <button type="button" className="lib-back" onClick={() => setAlbumKey(null)} aria-label="アルバムの一覧に戻る" title="アルバムの一覧に戻る">
            <BackIcon />
          </button>
          <div
            className="lib-head-art"
            aria-hidden="true"
            draggable={shownIds.length > 0}
            onDragStart={(e) => startTrackDrag(e, shownIds, album?.title ?? "")}
            title="サイドバーのプレイリストへドラッグすると、まとめて追加できます"
          >
            {album.coverTrackId && artOf(album.coverTrackId, true) ? (
              <img src={artOf(album.coverTrackId, true) ?? ""} alt="" />
            ) : (
              <NoteIcon />
            )}
          </div>
          <div className="lib-head-info">
            <div className="lib-head-kind">アルバム</div>
            <h2 className="lib-head-title">{album.title}</h2>
            <div className="lib-head-sub">
              {album.artist} ・ {shown.length} 曲 ・ {formatTotal(shownSec)}
            </div>
          </div>
          <div className="lib-head-actions">
            <button type="button" className="btn primary" disabled={!shown.some(playable)} onClick={() => playFirst(shown)}>
              <PlayIcon />
              再生
            </button>
            {baseUrl && online && (
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={uploadToAlbum}
                title={`保存先：${albumFolder || "ルート"}`}
              >
                <PlusIcon />
                音声を追加
              </button>
            )}
          </div>
        </header>
      )}

      {source === "artists" && artistKey !== null && (
        <header className="lib-head">
          <button type="button" className="lib-back" onClick={() => setArtistKey(null)} aria-label="アーティストの一覧に戻る" title="アーティストの一覧に戻る">
            <BackIcon />
          </button>
          <div
            className="lib-head-art round"
            aria-hidden="true"
            draggable={shownIds.length > 0}
            onDragStart={(e) => startTrackDrag(e, shownIds, artistKey ?? "")}
            title="サイドバーのプレイリストへドラッグすると、まとめて追加できます"
          >
            {(() => {
              const cover = shown.find((t) => t.hasCover);
              const art = cover ? artOf(cover.id, true) : null;
              return art ? <img src={art} alt="" /> : <span className="lib-initial">{[...(artistKey ?? "?")][0]}</span>;
            })()}
          </div>
          <div className="lib-head-info">
            <div className="lib-head-kind">アーティスト</div>
            <h2 className="lib-head-title">{artistKey}</h2>
            <div className="lib-head-sub">
              {groupAlbums(shown).length} 枚のアルバム ・ {shown.length} 曲 ・ {formatTotal(shownSec)}
            </div>
          </div>
          <div className="lib-head-actions">
            <button type="button" className="btn primary" disabled={!shown.some(playable)} onClick={() => playFirst(shown)}>
              <PlayIcon />
              再生
            </button>
          </div>
        </header>
      )}

      {source === "genres" && genreKey !== null && (
        <header className="lib-head">
          <button type="button" className="lib-back" onClick={() => setGenreKey(null)} aria-label="ジャンルの一覧に戻る" title="ジャンルの一覧に戻る">
            <BackIcon />
          </button>
          <div
            className={genreHue(genreKey ?? "") === null ? "lib-head-art genre none" : "lib-head-art genre"}
            style={genreHue(genreKey ?? "") === null ? undefined : ({ "--genre-hue": genreHue(genreKey ?? "") } as CSSProperties)}
            aria-hidden="true"
            draggable={shownIds.length > 0}
            onDragStart={(e) => startTrackDrag(e, shownIds, genreKey || NO_GENRE)}
            title="サイドバーのプレイリストへドラッグすると、まとめて追加できます"
          >
            <NoteIcon />
          </div>
          <div className="lib-head-info">
            <div className="lib-head-kind">ジャンル</div>
            <h2 className="lib-head-title">{genreKey || NO_GENRE}</h2>
            <div className="lib-head-sub">
              {shown.length} 曲 ・ {formatTotal(shownSec)}
            </div>
          </div>
          <div className="lib-head-actions">
            <button type="button" className="btn primary" disabled={!shown.some(playable)} onClick={() => playFirst(shown)}>
              <PlayIcon />
              再生
            </button>
          </div>
        </header>
      )}

      {/* ===== 移動先の候補（「移動先を探す」を選んだとき） ===== */}
      {relink && (
        <section className="lib-relink" aria-label="移動先の候補">
          <div className="lib-relink-head">
            <div>
              <strong>「{relink.track.title}」の移動先</strong>
              <div className="lib-relink-note">
                {relink.result.items.length === 0
                  ? "同じファイル名の候補は見つかりませんでした。場所が分かれば、パスを入力して直せます。"
                  : `同じファイル名の候補です${relink.result.truncated ? "（多すぎるため一部のみ）" : ""}。`}
              </div>
            </div>
            <button type="button" className="btn" onClick={() => setRelink(null)}>
              閉じる
            </button>
          </div>
          {relink.result.items.length > 0 && (
            <ul className="lib-relink-list">
              {relink.result.items.map((c) => (
                <li key={c.path} className="lib-relink-item">
                  <span className="lib-relink-path">{c.path}</span>
                  <span className="lib-relink-meta">
                    {formatSize(c.size)}
                    {c.size_matches ? "・サイズ一致" : ""}
                    {c.already_registered ? "・登録済み" : ""}
                  </span>
                  <button type="button" className="btn" disabled={busy} onClick={() => relinkTo(c.path)}>
                    ここに直す
                  </button>
                </li>
              ))}
            </ul>
          )}
          <form
            className="lib-relink-manual"
            onSubmit={(e) => {
              e.preventDefault();
              void relinkTo(manualPath.trim());
            }}
          >
            <input
              placeholder="移動先のパス（例：音楽/夏/海.flac）"
              aria-label="移動先のパスを手で入力"
              value={manualPath}
              onChange={(e) => setManualPath(e.target.value)}
            />
            <button type="submit" className="btn" disabled={busy || !manualPath.trim()}>
              このパスに直す
            </button>
          </form>
        </section>
      )}

      {/* ===== ホーム ===== */}
      {gridKind === "home" && !loading && albums.length > 0 && (
        <Home
          albums={albums}
          tracks={visible}
          recentIds={recentIds}
          artOf={artOf}
          onOpenAlbum={openAlbumFromHome}
          onPlayAlbum={(key) => {
            const list = visible.filter((t) => `${t.albumArtist}\u0000${t.album}` === key);
            playFirst(list);
          }}
          onPlayTrack={playFrom}
        />
      )}

      {/* ===== 一覧：アーティストのタイル ===== */}
      {gridKind === "artists" && (
        <div className="lib-albums">
          {artists.map((a) => {
            const art = a.coverTrackId ? artOf(a.coverTrackId, true) : null;
            return (
              <div key={a.name} className="lib-album">
                <div
                  className="lib-album-art"
                  draggable
                  onDragStart={(e) => startTrackDrag(e, visible.filter((t) => t.albumArtist === a.name).map((t) => t.id), a.name)}
                >
                  <button
                    type="button"
                    className="lib-album-cover round"
                    aria-label={`「${a.name}」を開く`}
                    onClick={() => setArtistKey(a.name)}
                  >
                    {art ? <img src={art} alt="" loading="lazy" /> : <span className="lib-initial">{[...a.name][0]}</span>}
                  </button>
                  <button
                    type="button"
                    className="lib-album-play"
                    aria-label={`「${a.name}」を再生`}
                    title="再生"
                    onClick={() => playFirst(visible.filter((t) => t.albumArtist === a.name))}
                  >
                    <PlayIcon />
                  </button>
                </div>
                <button type="button" className="lib-album-text center" tabIndex={-1} title={`${a.name}（${a.albumCount} 枚・${a.trackIds.length} 曲）`} onClick={() => setArtistKey(a.name)}>
                  <span className="lib-album-title">{a.name}</span>
                  <span className="lib-album-sub">
                    {a.albumCount} 枚 ・ {a.trackIds.length} 曲
                  </span>
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* ===== 一覧：ジャンルのタイル（ジャケットを 4 枚並べる） ===== */}
      {gridKind === "genres" && (
        <div className="lib-albums">
          {genres.map((g) => {
            const arts = g.coverTrackIds.map((id) => artOf(id, true)).filter((a): a is string => a !== null);
            const hue = genreHue(g.genre);
            return (
              <div key={g.genre} className="lib-album">
                <div
                  className="lib-album-art"
                  draggable
                  onDragStart={(e) => startTrackDrag(e, visible.filter((t) => t.genre === g.genre).map((t) => t.id), g.genre || NO_GENRE)}
                >
                  {/* ジャンルの色のカード。名前を大きく、そのジャンルのジャケットを 1 枚だけ斜めに差し込む（ジャンルごとの色は genreStyle.ts） */}
                  <button
                    type="button"
                    className={hue === null ? "lib-album-cover genre-tile none" : "lib-album-cover genre-tile"}
                    style={hue === null ? undefined : ({ "--genre-hue": hue } as CSSProperties)}
                    aria-label={`「${g.genre || NO_GENRE}」を開く`}
                    onClick={() => setGenreKey(g.genre)}
                  >
                    <span className="genre-name">{g.genre || NO_GENRE}</span>
                    <span className="genre-count">{g.trackIds.length} 曲</span>
                    {arts[0] && <img className="genre-art" src={arts[0]} alt="" loading="lazy" />}
                  </button>
                  <button
                    type="button"
                    className="lib-album-play"
                    aria-label={`「${g.genre || NO_GENRE}」を再生`}
                    title="再生"
                    onClick={() => playFirst(visible.filter((t) => t.genre === g.genre))}
                  >
                    <PlayIcon />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ===== 一覧：ジャケットの並び、または曲の表 ===== */}
      {gridKind === "home" || gridKind === "artists" || gridKind === "genres" ? null : showGrid ? (
        <div className="lib-albums">
          {albums.map((a) => {
            const art = a.coverTrackId ? artOf(a.coverTrackId, true) : null;
            return (
              <div key={a.key} className="lib-album">
                {/* ジャケット（押すとアルバムを開く）と、その上に重ねる再生ボタン */}
                <div
                  className="lib-album-art"
                  draggable
                  onDragStart={(e) => startTrackDrag(e, visible.filter((t) => `${t.albumArtist}\u0000${t.album}` === a.key).map((t) => t.id), a.title)}
                >
                  <button
                    type="button"
                    className="lib-album-cover"
                    aria-label={`「${a.title}」を開く`}
                    onClick={() => setAlbumKey(a.key)}
                  >
                    {art ? <img src={art} alt="" loading="lazy" /> : <NoteIcon />}
                  </button>
                  <button
                    type="button"
                    className="lib-album-play"
                    aria-label={`「${a.title}」を再生`}
                    title="再生"
                    onClick={() => {
                      const list = visible.filter((t) => `${t.albumArtist}\u0000${t.album}` === a.key);
                      playFirst(list);
                    }}
                  >
                    <PlayIcon />
                  </button>
                </div>
                {/* 名前の部分も押せるようにする（キーボードではジャケットのボタンで足りるので、移動先からは外す） */}
                <button type="button" className="lib-album-text" tabIndex={-1} title={`${a.title} — ${a.artist}`} onClick={() => setAlbumKey(a.key)}>
                  <span className="lib-album-title">{a.title}</span>
                  <span className="lib-album-sub">
                    {a.artist} ・ {a.trackIds.length} 曲
                    {a.trackIds.some((id) => unsentIds.has(id)) && (
                      <span className="lib-unsent"> ・ 未アップロード {a.trackIds.filter((id) => unsentIds.has(id)).length} 曲</span>
                    )}
                  </span>
                </button>
              </div>
            );
          })}
        </div>
      ) : (
        shown.length > 0 && (
          <table className="lib-table">
            <thead>
              <tr>
                <th className="c-num">#</th>
                {headCell("title", "曲名", "")}
                {headCell("artist", "アーティスト", "c-artist")}
                {album === null && headCell("album", "アルバム", "c-album")}
                {headCell("genre", "ジャンル", "c-genre")}
                {headCell("time", "時間", "c-time")}
                <th className="c-more" aria-label="操作" />
              </tr>
            </thead>
            <tbody>
              {shown.slice(0, rowLimit).map((t, i) => {
                const playing = player.current?.id === t.id;
                return (
                  <tr
                    key={t.id}
                    data-id={t.id}
                    tabIndex={0}
                    draggable={draggable}
                    className={[
                      playing && "playing",
                      menu?.id === t.id && "menu-open",
                      !playable(t) && "missing",
                      flashId === t.id && "flash",
                      dragIds.includes(t.id) && "dragging",
                      selected.has(t.id) && "selected",
                      dropAt?.id === t.id && (dropAt.after ? "drop-after" : "drop-before"),
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    onDragStart={(e) => {
                      // 選んだ曲をつかんだら、選んだ曲をまとめて動かす
                      const ids = selected.has(t.id) ? selectedIds : [t.id];
                      setDragIds(ids);
                      e.dataTransfer.effectAllowed = "copyMove";
                      // サイドバーのプレイリストに落とすと追加できるよう、曲の ID も運ぶ
                      e.dataTransfer.setData(TRACKS_MIME, JSON.stringify(ids));
                      if (ids.length === 1) e.dataTransfer.setData(TRACKS_LABEL_MIME, t.title); // 何も無いところに落とすと、曲名のプレイリストができる
                    }}
                    onDragEnter={(e) => dragOverRow(e, t.id)}
                    onDragOver={(e) => dragOverRow(e, t.id)}
                    onDrop={dropOnRow}
                    onDragEnd={endDrag}
                    onClick={(e) => clickRow(e, t.id)}
                    onDoubleClick={(e) => {
                      if (!e.metaKey && !e.ctrlKey && !e.shiftKey) playFrom(shown, i);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") playFrom(shown, i);
                    }}
                    onContextMenu={(e) => openMenu(e, t.id)}
                  >
                    <td className="c-num">
                      {playing ? <EqIcon playing={player.isPlaying} className="lib-eq" /> : <span className="num">{i + 1}</span>}
                    </td>
                    <td className="c-title">
                      <div className="title-cell">
                        {/* 小さなジャケット。無い曲・端末の曲は ♪ の枠で、高さと操作をそろえる。
                            ホバーで ▶ が重なり、押すと再生（再生中の曲なら一時停止）。どの一覧でも同じ場所・同じ操作にする */}
                        <span className="row-art" onClick={(e) => playButton(e, t.id, i)}>
                          {artOf(t.id, t.hasCover) ? <img src={artOf(t.id, t.hasCover) ?? ""} alt="" loading="lazy" /> : <NoteIcon />}
                          {playing && player.isPlaying ? <PauseIcon className="art-play" /> : <PlayIcon className="art-play" />}
                        </span>
                        <div className="title-body">
                          <div className="title-line">
                            <span className="title-text" title={t.title}>{t.title}</span>
                            {localPaths.has(t.id) && (
                              <span className="badge ok" title="端末に保存済み（オフラインで聴けます）">
                                <DownloadedIcon />
                              </span>
                            )}
                            {t.missing && !localPaths.has(t.id) && (
                              <span className="badge warn" title="Qi Drive にファイルが見つかりません（「…」→「移動先を探す」で直せます）">
                                <WarningIcon />
                              </span>
                            )}
                            {unsentIds.has(t.id) && (
                              <span className="lib-unsent" title="サーバーにまだ無い曲です（「端末だけの曲をサーバーに送る」で送れます）">
                                未アップロード
                              </span>
                            )}
                          </div>
                          {/* 狭い幅では、アーティストを曲名の下にまとめて出す */}
                          <div className="title-sub">{t.artist}</div>
                        </div>
                      </div>
                    </td>
                    <td className="c-artist" title={t.artist}>{t.artist}</td>
                    {album === null && <td className="c-album" title={t.album}>{t.album}</td>}
                    <td className="c-genre" title={t.genre}>{t.genre}</td>
                    <td className="c-time">{formatTime(t.durationSec)}</td>
                    <td className="c-more">
                      <button
                        type="button"
                        className="row-more"
                        aria-label={`「${t.title}」の操作`}
                        title="操作"
                        onClick={(e) => openMenu(e, t.id)}
                      >
                        <MoreIcon />
                      </button>
                    </td>
                  </tr>
                );
              })}
              {/* まだ描いていない行があるときの目印（見えてきたら続きを描く） */}
              {rowLimit < shown.length && (
                <tr ref={setMoreEl} className="lib-more" aria-hidden="true">
                  <td colSpan={album === null ? 7 : 6} />
                </tr>
              )}
            </tbody>
          </table>
        )
      )}

      {/* 一覧が空のとき */}

      {noServerAndNothing && serverError && (
        <ServerUnreachable baseUrl={baseUrl} error={serverError} busy={loading} onRetry={reload} onOpenSettings={onOpenSettings} />
      )}

      {/* 読み込みに失敗したときは「空」と誤解させないよう、出さない */}
      {!loading && !error && (showGrid ? gridCount === 0 : shown.length === 0) && (
        <div className="empty">
          <div className="empty-icon">{search ? <SearchIcon /> : <NoteIcon />}</div>
          <h2>{emptyText().title}</h2>
          <p>{emptyText().body}</p>
          {!search && !playlist && !offlineOnly && baseUrl && (
            <button type="button" className="btn primary" onClick={onOpenQiDrive}>
              Qi Drive を開く
            </button>
          )}
          {!search && !playlist && !offlineOnly && !baseUrl && !demo && (
            <button type="button" className="btn primary" onClick={onOpenDeviceSync}>端末の音声を取り込む</button>
          )}
        </div>
      )}
      {loading && tracks.length === 0 && <div className="lib-loading">読み込み中…</div>}

      {/* 件数と合計時間 */}
      {gridKind !== "home" && (showGrid ? gridCount > 0 : shown.length > 0) && (
        <div className="lib-foot">
          {gridKind === "albums"
            ? `${albums.length} 枚のアルバム`
            : gridKind === "artists"
              ? `${artists.length} 人のアーティスト`
              : gridKind === "genres"
                ? `${genres.length} のジャンル`
                : `${shown.length} 曲 ・ ${formatTotal(shownSec)}`}
          {/* 読み込み中は、全体の何曲まで読めたかを出す */}
          {loading && " ・ 読み込み中…"}
        </div>
      )}

      {/* 選んだ曲をまとめて操作する帯（一覧の下端に、スクロールしても見えるように置く）。
          1 曲を選んだだけ（クリックしただけ）のときは出さない。1 曲の操作は行の「…」メニューでできる */}
      {selectedIds.length > 1 && !showGrid && (
        <div className="selbar" role="toolbar" aria-label="選んだ曲の操作">
          <span className="selbar-count">{selectedIds.length} 曲を選択中</span>
          {playlists.some((p) => p.id !== playlist?.id) && (
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setPicker((cur) => (cur ? null : { x: r.left, y: r.top - 6 }));
              }}
            >
              <PlusIcon />
              プレイリストに追加
            </button>
          )}
          <button type="button" className="btn" onClick={() => queueSelected(true)}>
            次に再生
          </button>
          <button type="button" className="btn" onClick={() => queueSelected(false)}>
            キューの最後に追加
          </button>
          {playlist?.writable && (
            <button type="button" className="btn" disabled={busy} onClick={removeSelectedFromPlaylist}>
              このプレイリストから外す
            </button>
          )}
          <button type="button" className="link selbar-clear" onClick={clearSelection}>
            選択を解除
          </button>
        </div>
      )}
      {picker && (
        <TrackMenu
          x={picker.x}
          y={picker.y}
          above
          onClose={() => setPicker(null)}
          entries={[
            { kind: "heading", label: `${selectedIds.length} 曲を追加するプレイリスト` },
            ...playlists
              .filter((p) => p.id !== playlist?.id)
              .map(
                (p): MenuEntry => ({
                  kind: "item",
                  label: p.name,
                  disabled: busy || !p.writable,
                  onSelect: () => {
                    addManyTo(p, selectedIds);
                    clearSelection();
                  },
                }),
              ),
          ]}
        />
      )}

      {/* 操作の結果（少しすると消える） */}
      {notice && (
        <div className="toast" role="status">
          {notice}
        </div>
      )}

      {menu && menuTrack && <TrackMenu x={menu.x} y={menu.y} entries={menuEntries(menuTrack)} onClose={closeMenu} />}
      {info && (
        <TrackInfo
          track={info}
          where={demo ? "demo" : byId.get(info.id)?.server ? "server" : "device"}
          offline={localPaths.has(info.id)}
          onClose={() => setInfo(null)}
        />
      )}
    </div>
  );
}
