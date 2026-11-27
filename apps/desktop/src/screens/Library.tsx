// ライブラリ画面。
// Mujica API（または端末・デモ）の曲を一覧にし、行をクリックするとその曲から再生する。
// 再生そのものは画面の外のプレーヤー（PlayerContext）が受け持つので、別の画面に移っても音は止まらない。
// 検索は API 側で行う（検索語は少し待ってから送る）。
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DragEvent, MouseEvent } from "react";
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
  importFromServer,
  importLocalFiles,
  listLocalTracks,
  uploadFile,
} from "../qiDrive/client";
import { albumKeyOf, planSync, unsentTrackIds, uploadFolders } from "./syncPlan";
import { previewPlaylistSync, syncPlaylists } from "./playlistSync";
import { AUDIO_EXTENSIONS, formatSize } from "../qiDrive/paths";
import { isConnectionError } from "../qiDrive/errors";
import { useLibrary, startTrackDrag, TRACKS_LABEL_MIME, TRACKS_MIME, type View } from "../library/LibraryContext";
import { createPortal } from "react-dom";
import { silentWavBytes } from "./silentWav";
import {
  appendTrackId,
  appendTrackIds,
  audioUrl,
  coverUrl,
  suggestFolder,
  fetchAllTracks,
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
import { ServerUnreachable } from "./ServerUnreachable";
import { Home } from "./Home";
import type { ViewOptions } from "../App";
import { loadRecent, pushRecent, saveRecent } from "./homeData";
import { TrackInfo } from "./TrackInfo";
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

const PAGE_SIZE = 500; // 一覧 API が 1 回で返せる上限。続きは offset を進めて読む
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
};

export function Library({ active, baseUrl, view, detail, onView, searchSlot, reveal, onOpenSettings, onOpenQiDrive }: Props) {
  const player = usePlayer();
  // 参照先・窓口・プレイリストは、サイドバーと共通（LibraryContext）
  const { mode, api, playlists, setPlaylists, reloadToken } = useLibrary();
  const onServer = mode === "server"; // サーバー（またはデモ）の一覧を見ているか
  const source: SourceKey = view;
  const setSource = onView;
  const albumKey = detail.album; // アルバムの一覧で開いているアルバム
  const artistKey = detail.artist; // アーティストの一覧で開いているアーティスト
  const genreKey = detail.genre; // ジャンルの一覧で開いているジャンル
  // 詳細を開く・閉じる（履歴に残るので、戻るで元の一覧に戻れる）
  const setAlbumKey = (key: string | null) => onView(source, { detail: { album: key } });
  const setArtistKey = (key: string | null) => onView(source, { detail: { artist: key } });
  const setGenreKey = (key: string | null) => onView(source, { detail: { genre: key } });
  const [recent, setRecent] = useState<string[]>(() => loadRecent("server")); // 最近聴いた曲（新しい順）。ホームに使う
  const [sort, setSort] = useState<Sort>(null); // 曲の表の並べ替え（「曲」の一覧だけ。null は元の並び）
  const [query, setQuery] = useState(""); // 入力中の検索語
  const [search, setSearch] = useState(""); // API に送る検索語（入力が止まってから）
  const [tracks, setTracks] = useState<Track[]>([]);
  const [total, setTotal] = useState(0);
  const [renaming, setRenaming] = useState(false); // 表示中のプレイリストの名前を変更中か
  const [renameText, setRenameText] = useState(""); // 表示中のプレイリストの新しい名前
  const [confirmDelete, setConfirmDelete] = useState(false); // 削除の確認（二度押しで実行）
  const [busy, setBusy] = useState(false); // サーバーとのやりとり中（同時に操作させない）
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null); // 開いている曲のメニュー
  const [confirmRemove, setConfirmRemove] = useState(false); // ライブラリから外す確認（二度押しで実行）
  const [relink, setRelink] = useState<{ track: Track; result: RelinkCandidates } | null>(null); // 移動先の候補
  const [manualPath, setManualPath] = useState(""); // 移動先のパスを手で入力する欄
  const [offline, setOffline] = useState<Record<string, string>>({}); // 端末に保存済みの曲（曲 ID → パス）
  const [reloadKey, setReloadKey] = useState(0); // 増えると、曲の一覧を読み直す
  const [notice, setNotice] = useState<string | null>(null); // 操作の結果（少しすると消える）
  const [pendingSync, setPendingSync] = useState<number | null>(null); // 同期の前の警告（サーバーに無い曲の数）
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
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
  const [syncMenu, setSyncMenu] = useState<{ x: number; y: number } | null>(null); // 「サーバーと同期」のメニュー
  const moreRef = useRef<HTMLTableRowElement>(null); // 表の下端の目印（見えてきたら続きを描く）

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
  }, [api, search, reloadKey, reloadToken]);

  // プレイリストの一覧を読む（接続先が変わったとき）。
  // 読み終わるまでは空にしておく（前の参照先のプレイリストが残って見えないように）
  useEffect(() => {
    let live = true;
    setPlaylists([]);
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
  }, [api, reloadKey, reloadToken, setPlaylists]);

  // 別の一覧に移ったら、途中の確認や入力を取り消す
  useEffect(() => {
    setConfirmDelete(false);
    setRenaming(false);
  }, [source]);

  // 参照先が変わったら、その参照先の「最近聴いた曲」に読み替える
  useEffect(() => {
    setRecent(loadRecent(mode));
  }, [mode]);

  // 曲を聴き始めたら、「最近聴いた曲」に足して残す（ホームの「続きから」「最近聴いたアルバム」に使う）
  const playingId = player.current?.id ?? null;
  useEffect(() => {
    if (!playingId) return;
    setRecent((cur) => {
      const next = pushRecent(cur, playingId);
      if (next !== cur) saveRecent(mode, next);
      return next;
    });
  }, [playingId, mode]);

  // ホームで検索語を入れたら、結果が見える「曲」の一覧へ移る
  useEffect(() => {
    if (source === "home" && search) setSource("songs");
  }, [source, search, setSource]);

  // ホームの「アルバムを開く」：アルバムの一覧へ移り、そのアルバムを開く
  function openAlbumFromHome(key: string) {
    setSource("albums", { detail: { album: key } });
  }

  // 参照先を切り替えたら、プレイリストを見ていれば曲の一覧に戻す（プレイリストは参照先ごとに別物）
  const sourceRef = useRef(source);
  sourceRef.current = source;
  useEffect(() => {
    if (sourceRef.current.startsWith("pl:")) setSource("songs", { replace: true });
    setRelink(null);
  }, [mode, setSource]);

  // 開いたときに、端末に保存済みの曲を読む
  useEffect(() => {
    void refreshOffline();
  }, []);

  // 端末のライブラリで「未アップロード」の印を付けるために、サーバーの曲の内容のハッシュを読む（接続先が無ければ読まない）
  const [serverHashes, setServerHashes] = useState<Set<string> | null>(null);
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

  // 操作の結果は、少しすると消す
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // 表示する曲：プレイリストを選んでいれば、その並び順。それ以外は読み込んだ曲
  const playlistId = source.startsWith("pl:") ? source.slice(3) : null;
  const playlist = playlists.find((p) => p.id === playlistId) ?? null;
  const visible: Track[] = useMemo(
    () => (playlist === null ? tracks : playlistTracks(tracks, playlist.track_ids)),
    [tracks, playlist],
  );
  const albums = useMemo(() => groupAlbums(visible), [visible]);
  const album = albums.find((a) => a.key === albumKey) ?? null;
  // 端末の曲（id は内容のハッシュ）で、サーバーに無いもの＝未アップロード。接続先が無ければ印は付けない
  const unsentIds = useMemo(
    () => (mode === "device" ? unsentTrackIds(tracks.map((t) => t.id), serverHashes) : new Set<string>()),
    [mode, serverHashes, tracks],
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
  // 曲の行に小さなジャケットを出すか（ジャケットはサーバーにだけある。アルバムを開いているときは見出しにあるので出さない）

  // ジャケットの URL（サーバーの曲で、ジャケットがあるときだけ）
  const artOf = useCallback(
    (id: string, hasCover: boolean) => (baseUrl && mode === "server" && hasCover ? coverUrl(baseUrl, id) : null),
    [baseUrl, mode],
  );

  // 曲をプレーヤーのキューの形にする。音声の場所は、参照先と端末の保存状況で決める
  const toQueue = useCallback(
    (list: Track[]): QueueItem[] =>
      list.map((t) => ({
        id: t.id,
        title: t.title,
        artist: t.artist,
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

  // 何も流れていないときにプレーヤーの再生ボタンを押したら、今見ている一覧の頭から流す
  useEffect(() => {
    player.setIdleQueue(toQueue(shown));
  }, [player.setIdleQueue, toQueue, shown]);

  // 一覧の i 番目から再生する（同じ曲を選び直したときも、頭から流し直す）
  function playFrom(list: Track[], i: number) {
    if (list.length === 0) return;
    player.playQueue(toQueue(list), i);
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
  }, [source, search, mode, albumKey]);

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
  }, [source, search, sort, albumKey, mode]);

  // 表の下端の目印が見えてきたら（少し手前から）、続きの行を描く
  useEffect(() => {
    const target = moreRef.current;
    if (!target) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setRowLimit((n) => n + ROW_STEP);
      },
      { root: target.closest(".content"), rootMargin: "800px 0px" },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [rowLimit, shown.length]);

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
  async function saveTracks(plist: Playlist, trackIds: string[], done: string) {
    setBusy(true);
    try {
      const updated = await api.setPlaylistTracks(plist.id, trackIds);
      setPlaylists((ps) => ps.map((p) => (p.id === updated.id ? updated : p)));
      setNotice(done);
    } catch (e) {
      setNotice(`変更できませんでした：${String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  // 曲を、プレイリストの末尾に足す
  function addTo(plist: Playlist, id: string) {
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
    if (player.current?.id === id) player.toggle();
    else playFrom(shown, i);
  }

  // 複数の曲を、プレイリストの末尾に足す（入っている曲は飛ばす）
  function addManyTo(plist: Playlist, ids: string[]) {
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
    const problem = playlistNameError(renameText);
    if (problem) {
      setNotice(problem);
      return;
    }
    setBusy(true);
    try {
      const updated = await api.renamePlaylist(playlist.id, renameText.trim());
      setPlaylists((ps) => ps.map((p) => (p.id === updated.id ? updated : p)));
      setRenaming(false);
      setNotice(`名前を「${updated.name}」に変えました`);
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
      await api.deletePlaylist(playlist.id);
      setPlaylists((ps) => ps.filter((p) => p.id !== playlist.id));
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
      const updated = await api.rescanTrack(id);
      setTracks((ts) => ts.map((t) => (t.id === id ? toTrack(updated) : t)));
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

  // 曲をライブラリから外す（メニューで二度押しして実行）。Qi Drive のファイルは消えない
  async function removeFromLibrary(id: string) {
    if (busy) return;
    setBusy(true);
    try {
      await api.removeTrack(id);
      player.forget(id);
      setTracks((ts) => ts.filter((t) => t.id !== id));
      setTotal((n) => Math.max(0, n - 1));
      // プレイリストからも外れるので、読み直す
      setPlaylists(await api.listPlaylists());
      setNotice("ライブラリから外しました（Qi Drive のファイルは残ります）");
    } catch (e) {
      setNotice(`外せませんでした：${String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  // ===== 端末とサーバーのやりとり =====

  // 端末とサーバーのプレイリストを合わせる（片方だけの名前は作り、同じ名前は統合しない）
  // 先に、アップロードしていない曲がプレイリストにあるかを数える。あれば、続けるかを確認してもらう
  async function syncPlaylistsNow() {
    if (!baseUrl || busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const unsent = await previewPlaylistSync(baseUrl);
      if (unsent > 0) {
        setPendingSync(unsent);
        return;
      }
      setNotice(await syncPlaylists(baseUrl));
      setReloadKey((k) => k + 1);
    } catch (e) {
      setNotice(`プレイリストを合わせられませんでした：${String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  // 警告を見たうえで「このまま合わせる」を押したときの同期
  async function runPendingSync() {
    setPendingSync(null);
    if (!baseUrl || busy) return;
    setBusy(true);
    setNotice(null);
    try {
      setNotice(await syncPlaylists(baseUrl));
      setReloadKey((k) => k + 1);
    } catch (e) {
      setNotice(`プレイリストを合わせられませんでした：${String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  // サーバーにだけある曲を、端末に取り込む。内容のハッシュで比べ、足りない曲だけを取り込む。
  async function receiveServerOnly() {
    if (!baseUrl || busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const [local, manifest] = await Promise.all([listLocalTracks(""), fetchSyncManifest(baseUrl)]);
      const plan = planSync(
        local.map((t) => t.content_hash),
        manifest.tracks.map((t) => t.content_hash),
      );
      const wanted = new Set(plan.onlyServer);
      // 同じ内容は一度だけ取り込む
      const targets = manifest.tracks
        .filter((t): t is typeof t & { content_hash: string } => t.content_hash !== null && wanted.has(t.content_hash))
        .filter((t, i, all) => all.findIndex((x) => x.content_hash === t.content_hash) === i);
      let got = 0;
      let failed = 0;
      for (const [i, track] of targets.entries()) {
        setNotice(`取り込んでいます（${i + 1} / ${targets.length}）…`);
        try {
          await importFromServer(baseUrl, track.id, track.content_hash);
          got += 1;
        } catch {
          failed += 1;
        }
      }
      setNotice(`${got} 件を端末に取り込みました${failed > 0 ? `（${failed} 件は失敗）` : ""}。`);
      setReloadKey((k) => k + 1);
    } catch (e) {
      setNotice(`取り込めませんでした：${String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  // 端末にだけある曲を、サーバーに送る。送り先は、そのアルバムの曲が多いサーバーのフォルダ（無ければルート）。
  // 同じ内容はサーバーが一つにまとめるので、二重にはならない。
  async function sendDeviceOnly() {
    if (!baseUrl || busy) return;
    setBusy(true);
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
    const picked = await open({ multiple: true, filters: [{ name: "音声", extensions: AUDIO_EXTENSIONS }] });
    if (picked === null) return;
    const files = Array.isArray(picked) ? picked : [picked];
    setBusy(true);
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

  // 開いているアルバムに、端末の音声を追加する。送り先はアルバムの曲が多く置かれているフォルダ
  async function uploadToAlbum() {
    if (!baseUrl || busy || album === null) return;
    const folder = suggestFolder(shown.map((t) => t.sourcePath));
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
    setReloadKey((k) => k + 1); // 追加した曲を一覧に出す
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
      onSelect: () => {
        player.playNext(toQueue([track]));
        setNotice(`「${track.title}」を次に再生します`);
      },
    });
    add({
      kind: "item",
      label: "キューの最後に追加",
      onSelect: () => {
        player.addToQueue(toQueue([track]));
        setNotice(`「${track.title}」をキューの最後に追加しました`);
      },
    });
    add({ kind: "divider" });

    if (playlist !== null) {
      const i = playlist.track_ids.indexOf(track.id);
      add({ kind: "item", label: "上へ移動", disabled: busy || i <= 0, onSelect: () => moveInPlaylist(track.id, -1) });
      add({
        kind: "item",
        label: "下へ移動",
        disabled: busy || i < 0 || i >= playlist.track_ids.length - 1,
        onSelect: () => moveInPlaylist(track.id, 1),
      });
      add({ kind: "item", label: "このプレイリストから外す", disabled: busy, onSelect: () => removeFromPlaylist(track.id) });
    } else if (playlists.length > 0) {
      add({ kind: "heading", label: "プレイリストに追加" });
      for (const p of playlists) {
        const already = p.track_ids.includes(track.id);
        add({
          kind: "item",
          label: already ? `${p.name}（追加済み）` : p.name,
          disabled: busy || already,
          onSelect: () => addTo(p, track.id),
        });
      }
    }

    add({ kind: "divider" });
    add({ kind: "item", label: "曲の情報", onSelect: () => setInfo(track) });

    // ここから下はサーバーの曲だけの操作（端末のライブラリでは使えない）
    if (!onServer) return done();
    add({ kind: "divider" });
    if (baseUrl) {
      add(
        offline[track.id]
          ? { kind: "item", label: "端末の保存を消す", disabled: busy, onSelect: () => void dropOffline(track.id) }
          : { kind: "item", label: "端末に保存（オフライン用）", disabled: busy, onSelect: () => void saveOffline(track.id) },
      );
    }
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
  // サーバーにつながらない（届かなかった）ときは、一覧の代わりに案内を出す
  const offlineServer = error !== null && isConnectionError(error);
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
    if (playlist) return { title: "まだ曲がありません", body: "曲の「…」メニューから、このプレイリストに追加できます。" };
    if (!onServer)
      return { title: "端末のライブラリは空です", body: "「端末の音声を取り込む」で、この端末の音声ファイルを追加できます。" };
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

      {/* ===== 端末のライブラリの操作（取り込みと、サーバーとの同期） ===== */}
      {!onServer && (
        <div className="lib-device">
          <button type="button" className="btn primary" disabled={busy} onClick={importToDevice}>
            <PlusIcon />
            端末の音声を取り込む
          </button>
          <span className="grow" />
          <button
            type="button"
            className="btn"
            disabled={busy || !baseUrl}
            title={baseUrl ? "" : "接続先を設定すると使えます"}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setSyncMenu((cur) => (cur ? null : { x: r.right - 260, y: r.bottom + 4 }));
            }}
          >
            サーバーと同期
            <ChevronRightIcon className="btn-caret" />
          </button>
        </div>
      )}
      {syncMenu && (
        <TrackMenu
          x={syncMenu.x}
          y={syncMenu.y}
          onClose={() => setSyncMenu(null)}
          entries={[
            { kind: "item", label: "サーバーと比べる", disabled: busy, onSelect: () => void compareWithServer() },
            { kind: "divider" },
            { kind: "item", label: "端末だけの曲をサーバーに送る", disabled: busy, onSelect: () => void sendDeviceOnly() },
            { kind: "item", label: "サーバーだけの曲を端末に取り込む", disabled: busy, onSelect: () => void receiveServerOnly() },
            { kind: "divider" },
            { kind: "item", label: "プレイリストを合わせる", disabled: busy, onSelect: () => void syncPlaylistsNow() },
          ]}
        />
      )}

      {/* ===== お知らせ ===== */}
      {pendingSync !== null && (
        <div className="banner" role="alert">
          <span>
            プレイリストに、まだアップロードしていない曲が {pendingSync} 件あります。その曲はサーバーのプレイリストには入りません。
          </span>
          <button type="button" className="link" onClick={runPendingSync}>
            このまま合わせる
          </button>
          <button type="button" className="link" onClick={() => setPendingSync(null)}>
            やめる
          </button>
        </div>
      )}
      {!baseUrl && onServer && (
        <div className="banner" role="status">
          <span>デモの曲を表示しています。変更はサーバーに届きません。</span>
          <button type="button" className="link" onClick={onOpenSettings}>
            接続先を設定する
          </button>
        </div>
      )}
      {error && !offlineServer && (
        <div className="banner danger" role="alert">
          <WarningIcon />
          <span>{error}</span>
          <button type="button" className="link" disabled={loading} onClick={() => setReloadKey((k) => k + 1)}>
            もう一度読み込む
          </button>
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
            </div>
          </div>
          <div className="lib-head-actions">
            <button type="button" className="btn primary" disabled={shown.length === 0} onClick={() => playFrom(shown, 0)}>
              <PlayIcon />
              再生
            </button>
            {onServer && !renaming && (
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
            {onServer && (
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
            <button type="button" className="btn primary" onClick={() => playFrom(shown, 0)}>
              <PlayIcon />
              再生
            </button>
            {baseUrl && onServer && (
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={uploadToAlbum}
                title={`保存先：${suggestFolder(shown.map((t) => t.sourcePath)) || "ルート"}`}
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
            <button type="button" className="btn primary" disabled={shown.length === 0} onClick={() => playFrom(shown, 0)}>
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
            className="lib-head-art genre"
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
            <button type="button" className="btn primary" disabled={shown.length === 0} onClick={() => playFrom(shown, 0)}>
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
          recentIds={recent}
          artOf={artOf}
          onOpenAlbum={openAlbumFromHome}
          onPlayAlbum={(key) => {
            const list = visible.filter((t) => `${t.albumArtist}\u0000${t.album}` === key);
            playFrom(list, 0);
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
                    onClick={() => playFrom(visible.filter((t) => t.albumArtist === a.name), 0)}
                  >
                    <PlayIcon />
                  </button>
                </div>
                <button type="button" className="lib-album-text center" tabIndex={-1} onClick={() => setArtistKey(a.name)}>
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
            return (
              <div key={g.genre} className="lib-album">
                <div
                  className="lib-album-art"
                  draggable
                  onDragStart={(e) => startTrackDrag(e, visible.filter((t) => t.genre === g.genre).map((t) => t.id), g.genre || NO_GENRE)}
                >
                  <button
                    type="button"
                    className={arts.length >= 4 ? "lib-album-cover mosaic" : "lib-album-cover genre"}
                    aria-label={`「${g.genre || NO_GENRE}」を開く`}
                    onClick={() => setGenreKey(g.genre)}
                  >
                    {arts.length >= 4 ? arts.map((a) => <img key={a} src={a} alt="" loading="lazy" />) : <span className="lib-initial">{[...(g.genre || "?")][0]}</span>}
                  </button>
                  <button
                    type="button"
                    className="lib-album-play"
                    aria-label={`「${g.genre || NO_GENRE}」を再生`}
                    title="再生"
                    onClick={() => playFrom(visible.filter((t) => t.genre === g.genre), 0)}
                  >
                    <PlayIcon />
                  </button>
                </div>
                <button type="button" className="lib-album-text" tabIndex={-1} onClick={() => setGenreKey(g.genre)}>
                  <span className="lib-album-title">{g.genre || NO_GENRE}</span>
                  <span className="lib-album-sub">{g.trackIds.length} 曲</span>
                </button>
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
                      playFrom(list, 0);
                    }}
                  >
                    <PlayIcon />
                  </button>
                </div>
                {/* 名前の部分も押せるようにする（キーボードではジャケットのボタンで足りるので、移動先からは外す） */}
                <button type="button" className="lib-album-text" tabIndex={-1} onClick={() => setAlbumKey(a.key)}>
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
                      t.missing && "missing",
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
                            <span className="title-text">{t.title}</span>
                            {offline[t.id] && (
                              <span className="badge ok" title="端末に保存済み（オフラインで聴けます）">
                                <DownloadedIcon />
                              </span>
                            )}
                            {t.missing && (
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
                    <td className="c-artist">{t.artist}</td>
                    {album === null && <td className="c-album">{t.album}</td>}
                    <td className="c-genre">{t.genre}</td>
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
                <tr ref={moreRef} className="lib-more" aria-hidden="true">
                  <td colSpan={album === null ? 7 : 6} />
                </tr>
              )}
            </tbody>
          </table>
        )
      )}

      {/* 一覧が空のとき */}
      {/* サーバーにつながらないとき：何を確かめればよいかと、やり直しのボタン */}
      {offlineServer && error && (
        <ServerUnreachable
          baseUrl={baseUrl}
          error={error}
          busy={loading}
          onRetry={() => setReloadKey((k) => k + 1)}
          onOpenSettings={onOpenSettings}
        />
      )}
      {/* 読み込みに失敗したときは「空」と誤解させないよう、出さない */}
      {!loading && !error && (showGrid ? gridCount === 0 : shown.length === 0) && (
        <div className="empty">
          <div className="empty-icon">{search ? <SearchIcon /> : <NoteIcon />}</div>
          <h2>{emptyText().title}</h2>
          <p>{emptyText().body}</p>
          {!search && !playlist && onServer && baseUrl && (
            <button type="button" className="btn primary" onClick={onOpenQiDrive}>
              Qi Drive を開く
            </button>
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
          {loading && ` ・ 読み込み中（${tracks.length} / ${total} 曲）`}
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
          {playlist && (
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
                  disabled: busy,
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
          where={!onServer ? "device" : baseUrl ? "server" : "demo"}
          offline={offline[info.id] !== undefined}
          onClose={() => setInfo(null)}
        />
      )}
    </div>
  );
}
