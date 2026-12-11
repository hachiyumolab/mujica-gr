// ライブラリ画面。
// Mujica API（または端末・デモ）の曲を一覧にし、行をクリックするとその曲から再生する。
// 再生そのものは画面の外のプレーヤー（PlayerContext）が受け持つので、別の画面に移っても音は止まらない。
// 同じカタログを使い、検索と絞り込みは画面で行う。
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { t, t as tr, useI18n } from "../i18n";
import type { CSSProperties, MouseEvent, ReactNode } from "react";
import "./Library.css";
import { convertFileSrc } from "@tauri-apps/api/core";
import {
  deleteOffline,
  downloadTrack,
  cancelDownloads,
  resetDownloadCancel,
  onDownloadProgress,
  removeLocalTrack,
  uploadFile,
  DOWNLOAD_CANCELLED,
  offlineEntries,
  setOfflineOrigin,
  type OfflineEntry,
  type RelinkCandidates,
} from "../qiDrive/client";
import { formatSize } from "../qiDrive/paths";
import type { LibraryPlaylist } from "../library/catalog";
import { useLibrary, startTrackDrag, TRACKS_LABEL_MIME, TRACKS_MIME, type View } from "../library/LibraryContext";
import { watchListening } from "../listening/listeningStore";
import { isPersonalList, MARK_LISTS } from "../listening/listeningData";
import { TrackMarks } from "../player/TrackMarks";
import { createPortal } from "react-dom";
import { silentWavBytes } from "./silentWav";
import { getStreamQuality } from "../library/streamQuality";
import { stackLayout } from "./coverStack";
import {
  appendTrackId,
  appendTrackIds,
  audioUrl,
  coverAt,
  coverUrl,
  groupAlbums,
  pickCovers,
  MAX_STACKED_COVERS,
  groupArtists,
  artistPageTracks,
  groupGenres,
  moveTrackId,
  moveTrackIdTo,
  nextSort,
  playlistNameError,
  playlistTracks,
  artistNames,
  matchTracks,
  rangeIds,
  sortTracks,
  toTrack,
  withoutTrackId,
  withoutTrackIds,
  type Sort,
  type SortKey,
  type Track,
  formatArtists,
  keepAddedElsewhere,
} from "./libraryData";
import { formatTime } from "./playback";
import { usePlayer, type QueueItem } from "../player/PlayerContext";
import { TrackMenu, type MenuEntry } from "./TrackMenu";
import { CollectionPlayback, type CollectionAction } from "./CollectionPlayback";
import { Home } from "./Home";
import { genreHue } from "./genreStyle";
import type { ViewOptions } from "../App";
import { albumKeyOf, loadRecent, pushRecent, saveRecent } from "./homeData";
import { TrackInfo } from "./TrackInfo";
import { ServerUnreachable } from "./ServerUnreachable";
import { MarqueeLabel } from "../MarqueeLabel";
import { ConfirmDialog } from "./ConfirmDialog";
import { PlaylistEditor } from "./PlaylistEditor";
import { MyBoomCard } from "./MyBoomCard";
import { AlbumStack, albumStackOf } from "./AlbumStack";
import { SmartDownloader } from "../library/SmartDownloader";
import { QUALITY_LABELS, getDownloadPreferences, useDownloadPreferences, type SavedEntry } from "../library/smartDownload";
import { LibraryStatusBar } from "./LibraryStatusBar";
import { GroupTable, type GroupColumn, type GroupRow } from "./GroupTable";
import { startDragReorder } from "../dragReorder";
import { useMarquee } from "./useMarquee";
import { TOUCH, useLongPress } from "./useLongPress";
import { useStickyHeadClip } from "./stickyHeadClip";
import { useScrollTopOnFilter } from "./listScroll";
import { burstDopaGlitter, snapshotForDopa } from "../dopagakiBus";
import { IS_PWA } from "../pwa";
import {
  GROUP_SORTS,
  SONG_SORTS,
  defaultDir,
  dirLabels,
  dirOrder,
  firstGroupSort,
  TILE_DEFAULT,
  TILE_MAX,
  TILE_MIN,
  THUMB_MAX,
  THUMB_MIN,
  clampSize,
  isThumbSize,
  selectedTilesLabel,
  shortDir,
  groupColumnVisible,
  trackColumns,
  wheelTileStep,
  isGroupSortFor,
  isTileSize,
  isTileCols,
  pinchColumns,
  readPref,
  songSortLabel,
  sortGroups,
  writePref,
  type GridKind,
  type GroupSort,
  type GroupSortKey,
  type TileKind,
} from "./gridView";
import { DownloadPanel } from "./DownloadPanel";
import { cancelRest, finishItem, newBatch, progressItem, startItem, type DownloadBatch } from "./downloadBatch";
import { GAME_HOME, type GamePage } from "../game/gamePage";
import { Game, type GameTrack } from "./Game";
import { Reflection, type ReflectionTab } from "./Reflection";
import { discoveryTracks, homeDiscovery, mixDiscovery, outsidePlaylist, playCounts, trackKey, type TrackMemory } from "../listening/listeningData";
import {
  BackIcon,
  CheckIcon,
  ChevronRightIcon,
  CloseIcon,
  DownloadedIcon,
  EqIcon,
  HeartIcon,
  MoreIcon,
  NoteIcon,
  PauseIcon,
  PlayIcon,
  PlaylistIcon,
  PlusIcon,
  QueueIcon,
  SearchIcon,
  SortIcon,
  SavedOnDeviceIcon,
  StarIcon,
  StorageIcon,
  TrashIcon,
  UploadIcon,
  WarningIcon,
} from "../icons";
import { describeError } from "../qiDrive/errors";

// 選択の印は、再生の印と別に描く。再生中の曲を選んでも両方が見える。
function TrackSelectionMark() {
  const label = tr("select.songs", { count: 1 });
  return <span className="lib-track-selected-mark" role="img" aria-label={label} title={label}><CheckIcon /></span>;
}

const SEARCH_DELAY_MS = 300; // 検索語を入力してから送るまでの待ち時間
const NOTICE_MS = 4000; // 操作の結果を出しておく時間
const ROW_STEP = 300; // 曲の表を一度に描く行数（数千曲でも重くならないよう、スクロールに合わせて足していく）
// Mac かどうか（キーの割り当てを、Mac と Windows で分ける）
const IS_MAC = /Mac/i.test(navigator.platform);
// プレイリストのページの、下の段（自分で作ったプレイリスト）の見出し
// 読むたびに今の言語にするため、関数にしてある
const madePlaylistsLabel = () => t("lib.myPlaylists");

// 表示する一覧（サイドバーで選ぶ）。`pl:` の後ろはプレイリストの ID。
type SourceKey = View;

// ジャンルの無い曲をまとめた項目の表示名
const noGenre = () => t("lib.noGenre");

// 曲の長さの合計を「1時間 5分」「31分」のように表す（言語に合わせる）
function formatTotal(sec: number): string {
  const min = Math.round(sec / 60);
  if (min < 60) return t("lib.durationMin", { min });
  return t("lib.durationHour", { hours: Math.floor(min / 60), min: min % 60 });
}

type Props = {
  nowOpen: boolean; // 再生画面が手前にあるときは、裏の一覧を編集しない。
  active: boolean; // いま表示されているか（隠れているあいだは、キー操作を受け取らない）
  baseUrl: string; // Mujica API の接続先（設定画面で保存したもの。変わったら読み直す）
  view: View; // 見ている一覧（サイドバーで選ぶ）
  detail: { album: string | null; artist: string | null; artistAlbumOnly?: true; genre: string | null; reflectionTab?: ReflectionTab; game?: GamePage };
  onView: (view: View, options?: ViewOptions) => void; // 一覧や詳細を移る（アルバムを開く・プレイリストを消したときなど）
  searchSlot: HTMLElement | null; // 検索欄を置く場所（上部のバーの右）
  searchInHead?: boolean; // 検索欄を、上部のバーではなく一覧の見出し（ページ名の下）に置く（スマホ）
  headSlot: HTMLElement | null; // 一覧の見出しを置く場所（上部のバーのすぐ下。スクロールする本文の外）
  footSlot: HTMLElement | null; // ステータスバーを置く場所（本文の下。スクロールする本文の外）
  reveal: { id: string; n: number; detail?: true } | null; // プレーヤーから曲やその詳細を開く
  onOpenSettings: () => void;
  onOpenQiDrive: () => void;
  onOpenDeviceSync: () => void;
};

export function Library({ active, nowOpen, baseUrl, view, detail, onView, searchSlot, searchInHead = false, headSlot, footSlot, reveal, onOpenSettings, onOpenQiDrive, onOpenDeviceSync }: Props) {
  useI18n(); // 言語が変わったら描き直す
  const player = usePlayer();
  const { tracks: catalog, byId, playlists, api, demo, online, loading, serverError, deviceError, reload,
    addToPlaylist, listening, listeningScope, resolveMemory, marks, canMark, toggleMark, reload: reloadCatalog } = useLibrary();
  const supportsDownloads = !demo && !IS_PWA;
  const error = serverError ?? deviceError;
  // 「検索」のページは、曲の一覧に検索欄を付けたもの。検索語を入れるまでは、曲を並べない
  const searchPage = view === "search";
  const source: SourceKey = searchPage ? "songs" : view;
  const setSource = onView;
  // 振り返り・ゲームは、曲の一覧ではない（一覧の操作・先頭の曲を探す処理などを止める）
  const isShell = source === "reflection" || source === "game";
  const albumKey = detail.album; // アルバムの一覧で開いているアルバム
  const artistKey = detail.artist; // アーティストの一覧で開いているアーティスト
  const [albumArtistsOnly, setAlbumArtistsOnly] = useState(() =>
    readPref("artists.albumOnly", false, (value): value is boolean => typeof value === "boolean"),
  );
  const genreKey = detail.genre; // ジャンルの一覧で開いているジャンル
  // ジャケットが何種類もあるアルバムで、重ねて見せる絵を選ぶ乱数の種。ページを開くたびに選び直し、
  // 見ている間（スクロール・再生が進む・一覧の読み込み）は変えない（描き直すたびに変えると、ちらつく）
  const coverVisit = `${source}\u0000${albumKey ?? ""}\u0000${artistKey ?? ""}\u0000${genreKey ?? ""}`;
  const [coverSeed, setCoverSeed] = useState(() => ({ visit: coverVisit, seed: Math.floor(Math.random() * 2 ** 31) }));
  if (coverSeed.visit !== coverVisit) setCoverSeed({ visit: coverVisit, seed: Math.floor(Math.random() * 2 ** 31) });
  // 詳細を開く・閉じる（履歴に残るので、戻るで元の一覧に戻れる）
  const setAlbumKey = (key: string | null) => onView(source, { detail: { album: key } });
  const setArtistKey = (key: string | null) => onView(source, {
    detail: { artist: key, artistAlbumOnly: key !== null && albumArtistsOnly ? true : undefined },
  });
  const setGenreKey = (key: string | null) => onView(source, { detail: { genre: key } });
  const [recent, setRecent] = useState<string[]>(() => loadRecent("unified").length ? loadRecent("unified") : [...loadRecent("server"), ...loadRecent("device")]); // 最近聴いた曲（新しい順）。ホームに使う
  const [sort, setSort] = useState<Sort>(null); // 曲の表の並べ替え（「曲」の一覧だけ。null は元の並び）
  const [query, setQuery] = useState(""); // 入力中の検索語
  const [settledQuery, setSettledQuery] = useState(""); // 一覧で表示に使う検索語（入力が止まってから）
  const [playlistQuery, setPlaylistQuery] = useState(""); // プレイリスト名の検索語は、開いた先の曲の絞り込みには使わない
  const playlistIndex = source === "playlists";
  // スマホの一覧では、検索欄の右に並べ替えのボタンが並び、欄が狭くなる。案内は短く「検索」にする（途中で切れないように）
  const shortSearchHint = searchInHead && !searchPage && source !== "artists";
  const playlistSearch = playlistQuery.trim().normalize("NFKC").toLocaleLowerCase();
  const search = source === "home" || playlistIndex ? "" : settledQuery;
  const searchInput = playlistIndex ? playlistQuery : query;
  function openPlaylist(id: string) {
    setQuery("");
    setSettledQuery("");
    setSource(`pl:${id}`);
  }
  const [libraryScope, setLibraryScope] = useState<"all" | "device">("all");
  const [renaming, setRenaming] = useState(false); // 表示中のプレイリストの名前を変更中か
  const [renameText, setRenameText] = useState(""); // 表示中のプレイリストの新しい名前
  const [confirmDelete, setConfirmDelete] = useState(false); // プレイリストの削除の確認の窓を開いているか
  const [confirmDeleteMany, setConfirmDeleteMany] = useState<LibraryPlaylist[] | null>(null); // 選んだプレイリストをまとめて削除する前の、確認の窓に出すもの
  const [busy, setBusy] = useState(false); // サーバーとのやりとり中（同時に操作させない）
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null); // 開いている曲のメニュー
  const [cardMenu, setCardMenu] = useState<{ x: number; y: number; trackIds: string[]; label: string } | null>(null); // タイルの右クリックのメニュー
  const [confirmRemove, setConfirmRemove] = useState<Track | null>(null); // ライブラリから外す前の、確認の窓に出す曲
  const [relink, setRelink] = useState<{ track: Track; result: RelinkCandidates } | null>(null); // 移動先の候補
  const [manualPath, setManualPath] = useState(""); // 移動先のパスを手で入力する欄
  const [offline, setOffline] = useState<Record<string, string>>({}); // 端末に保存済みの曲（曲 ID → パス）
  const [offlineMeta, setOfflineMeta] = useState<Map<string, OfflineEntry>>(new Map()); // 保存の記録（サーバーの曲 ID → 品質・自分で保存したか自動か）
  const downloadPrefs = useDownloadPreferences(); // ダウンロード品質（F25）とスマートダウンロード（F26）の設定
  const [confirmDropOffline, setConfirmDropOffline] = useState<string[] | null>(null);
  const [confirmRemoveLocal, setConfirmRemoveLocal] = useState<string[] | null>(null); // 端末から削除する前の確認（未アップロードの曲を含むとき）
  const [uploading, setUploading] = useState<Set<string>>(new Set()); // サーバーに送っている曲
  const uploadLock = useRef(false);
  const bulkOfflineButton = useRef<HTMLButtonElement>(null);
  const offlineRead = useRef(0);
  const offlineLock = useRef(false);
  const cancelRequested = useRef(false); // 一括保存の「中止」を押したか
  const [batch, setBatch] = useState<DownloadBatch | null>(null); // 一括保存の進み具合（右下のパネル。終わっても、閉じるまで残す）
  const [batchOpen, setBatchOpen] = useState(false); // パネルの曲の一覧を開いているか
  const [offlineWork, setOfflineWork] = useState<{ ids: ReadonlySet<string>; completed: number; total: number; downloading: boolean } | null>(null);
  const [notice, setNotice] = useState<string | null>(null); // 操作の結果（少しすると消える）
  const [flashId, setFlashId] = useState<string | null>(null); // 場所を見せた曲（少しのあいだ光らせる）
  const pendingReveal = useRef<string | null>(null); // 一覧を切り替えてから見せる曲
  const detailTitle = useRef<HTMLHeadingElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [rowLimit, setRowLimit] = useState(ROW_STEP); // 曲の表で描く行数
  // プレイリストの行をドラッグで並べ替えているとき：動かしている曲と、落とす先（その曲の前か後ろ）
  const [dragIds, setDragIds] = useState<string[]>([]); // ドラッグしている曲（選んだ曲をまとめて動かすこともある）
  // ⌘ / Shift を押しながらのクリックで選んだ曲（まとめて操作する）。anchor は Shift での範囲選択の起点
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const anchorRef = useRef<string | null>(null);
  const [picker, setPicker] = useState<{ x: number; y: number } | null>(null); // 選んだ曲を足すプレイリストの選択肢
  const [selMenu, setSelMenu] = useState<{ kind: "queue" | "more"; x: number; y: number } | null>(null); // 選択中の帯の「キュー」「…」のメニュー
  const [selectedTiles, setSelectedTiles] = useState<Set<string>>(new Set()); // 範囲選択・⌘クリックで選んだタイル（アルバム・アーティスト・ジャンル）
  const [sortMenu, setSortMenu] = useState<{ x: number; y: number } | null>(null); // 並び順のメニュー
  const [editing, setEditing] = useState<LibraryPlaylist | null>(null); // 編集の窓で開いているプレイリスト（開いた時点の内容）
  const [playlistMenu, setPlaylistMenu] = useState<{ x: number; y: number } | null>(null); // プレイリストの見出しの「…」のメニュー
  // 一覧の見せ方（端末に覚えておく）：「曲」を表で見るかタイルで見るか、まとまりの並び順、ページごとのタイルの大きさ
  // 表で見るかタイルで見るか（ページごと。「曲」ははじめは表、アルバム・アーティスト・ジャンルはタイル）
  const [viewMode, setViewMode] = useState<Record<TileKind, "table" | "tiles">>(() => {
    const isMode = (v: unknown): v is "table" | "tiles" => v === "table" || v === "tiles";
    return {
      songs: readPref("songsView", "table", isMode),
      albums: readPref("mode.albums", "tiles", isMode),
      artists: readPref("mode.artists", "tiles", isMode),
      genres: readPref("mode.genres", "tiles", isMode),
      playlists: readPref("mode.playlists", "tiles", isMode),
    };
  });
  const anchorTileRef = useRef<string | null>(null); // 表で Shift を押しながら選ぶときの起点
  const [groupSort, setGroupSort] = useState<Record<GridKind, GroupSort>>(() => ({
    albums: readPref("sort.albums", firstGroupSort("albums"), isGroupSortFor("albums")),
    artists: readPref("sort.artists", firstGroupSort("artists"), isGroupSortFor("artists")),
    genres: readPref("sort.genres", firstGroupSort("genres"), isGroupSortFor("genres")),
    playlists: readPref("sort.playlists", firstGroupSort("playlists"), isGroupSortFor("playlists")),
  }));
  // スマホ幅のタイルの列数（ピンチで変えるまでは null＝画面の幅に合わせる）
  const [tileCols, setTileCols] = useState<Record<TileKind, number | null>>(() => {
    const read = (kind: TileKind) => readPref<number | null>(`cols.${kind}`, null, isTileCols);
    return { albums: read("albums"), artists: read("artists"), genres: read("genres"), playlists: read("playlists"), songs: read("songs") };
  });
  const [tileSize, setTileSize] = useState<Record<TileKind, number>>(() => ({
    albums: readPref("tile.albums", TILE_DEFAULT, isTileSize),
    artists: readPref("tile.artists", TILE_DEFAULT, isTileSize),
    genres: readPref("tile.genres", TILE_DEFAULT, isTileSize),
    playlists: readPref("tile.playlists", TILE_DEFAULT, isTileSize),
    songs: readPref("tile.songs", TILE_DEFAULT, isTileSize),
  }));
  // 表のときの、行の左のジャケットの大きさ（ページごと。曲の表ははじめ 32px、アルバムなどの表は 48px）
  const [thumbSize, setThumbSize] = useState<Record<TileKind, number>>(() => ({
    songs: readPref("thumb.songs", 32, isThumbSize),
    albums: readPref("thumb.albums", 48, isThumbSize),
    artists: readPref("thumb.artists", 48, isThumbSize),
    genres: readPref("thumb.genres", 48, isThumbSize),
    playlists: readPref("thumb.playlists", 48, isThumbSize),
  }));
  const rootRef = useRef<HTMLDivElement>(null); // 範囲選択でタイルを探す範囲
  // 表の枠（.lib-table-frame）と、その実際の幅。サイドバーの開閉やウィンドウの幅で変わる
  const [tableFrame, setTableFrame] = useState<HTMLDivElement | null>(null);
  const [tableWidth, setTableWidth] = useState(0);
  // 列見出しが本文の中で上に止まる画面（アルバム・プレイリストなど）で、見出しの下に入った行を切り取る
  const trackHeadClip = useStickyHeadClip();
  useEffect(() => {
    if (!tableFrame) return;
    // 丸めずに持つ。外に描く列見出しの枠に同じ幅を渡し、列の位置を小数までそろえる
    const observer = new ResizeObserver(() => setTableWidth(tableFrame.getBoundingClientRect().width));
    observer.observe(tableFrame);
    return () => observer.disconnect();
  }, [tableFrame]);
  // 表の列見出しの置き場所（一覧の見出しの下。スクロールする本文の外）
  const [colHead, setColHead] = useState<HTMLDivElement | null>(null);
  const stopReorder = useRef<(() => void) | null>(null);
  const [pendingReorder, setPendingReorder] = useState<{ playlistId: string; ids: string[] } | null>(null);
  useEffect(() => () => stopReorder.current?.(), [active, source]);
  const [info, setInfo] = useState<Track | null>(null); // 「曲の情報」で見ている曲
  // 表の下端の目印（見えてきたら続きを描く）。ref ではなく state に持つ：
  // ホームなど、表が無い画面から曲の一覧へ移ったときに、目印が現れたことを知って、見張りを作れるようにするため
  const [moreEl, setMoreEl] = useState<HTMLElement | null>(null);

  // 検索語は入力が止まってから送る
  useEffect(() => {
    const timer = window.setTimeout(() => setSettledQuery(query.trim()), SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [query]);

  // 別の一覧に移ったら、途中の確認や入力を取り消す
  useEffect(() => {
    setConfirmDelete(false);
    setConfirmDeleteMany(null);
    setRenaming(false);
  }, [source, listeningScope]);

  // 曲を聴き始めたら、「最近聴いた曲」に足して残す（ホームの「続きから」「最近聴いたアルバム」に使う）
  const currentId = player.current?.id ?? null;
  const playingId = currentId ? (byId.get(currentId)?.track.id ?? currentId) : null;
  const isPlaying = player.isPlaying;
  useEffect(() => watchListening((change) => {
    if ("historyReset" in change) setRecent([]);
  }), []);
  useEffect(() => {
    if (!playingId || !isPlaying) return;
    setRecent((cur) => {
      const next = pushRecent(cur, playingId);
      if (next !== cur) saveRecent("unified", next);
      return next;
    });
  }, [playingId, isPlaying]);

  // ホームの「アルバムを開く」：アルバムの一覧へ移り、そのアルバムを開く
  function openAlbumFromHome(key: string) {
    setSource("albums", { detail: { album: key } });
  }

  useEffect(() => {
    setRelink(null);
    setInfo(null);
    setMenu(null);
  }, [baseUrl]);

  // 設定でダウンロードを削除した後も、ライブラリへ戻ったときに反映する。
  useEffect(() => {
    if (active && supportsDownloads) void refreshOffline();
  }, [active, supportsDownloads]);

  const { localPaths, downloadedIds } = useMemo(() => {
    const paths = new Map<string, string>();
    const ids = new Map<string, string[]>();
    for (const [id, path] of Object.entries(offline)) {
      const entry = byId.get(id);
      if (!entry?.server) continue;
      paths.set(entry.track.id, path);
      const copies = ids.get(entry.track.id) ?? [];
      copies.push(id);
      ids.set(entry.track.id, copies);
    }
    for (const entry of catalog) {
      if (entry.device) paths.set(entry.track.id, entry.device.path);
    }
    return { localPaths: paths, downloadedIds: ids };
  }, [catalog, byId, offline]);
  const downloadSources = useMemo(() => {
    const sources = new Map<string, string>();
    if (!supportsDownloads || !online || !baseUrl) return sources;
    for (const { track, server } of catalog) {
      if (server && !server.source_missing && !localPaths.has(track.id)) sources.set(track.id, server.id);
    }
    return sources;
  }, [catalog, localPaths, baseUrl, online, supportsDownloads]);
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
  const scopeAvailable = !IS_PWA && !!baseUrl && (source === "songs" || source === "artists" || source === "albums" || source === "genres");
  const deviceOnly = scopeAvailable && libraryScope === "device";
  // 曲が絞り込まれている範囲を離れたら、その一覧に対する確認を閉じる。
  useEffect(() => {
    setConfirmDropOffline(null);
  }, [active, baseUrl, source, albumKey, artistKey, genreKey, deviceOnly, search]);

  const visible: Track[] = useMemo(() => {
    const order = pendingReorder && pendingReorder.playlistId === playlist?.id ? pendingReorder.ids : playlist?.track_ids;
    const list = order ? playlistTracks(tracks, order) : source.startsWith("pl:") ? [] : tracks;
    return matchTracks(list, search).filter((track) => !deviceOnly || localPaths.has(track.id));
  }, [tracks, playlist, pendingReorder, source, search, deviceOnly, localPaths]);
  const albums = useMemo(() => groupAlbums(visible), [visible]);
  // 表示する曲が０件になっても、開いているアルバムの名前とジャケットは残す。
  const album = useMemo(() => albumKey === null ? null
    : groupAlbums(tracks.filter((track) => albumKeyOf(track) === albumKey))[0] ?? null, [albumKey, tracks]);
  const unsentIds = useMemo(
    () => new Set(online && baseUrl ? catalog.filter((entry) => entry.device && !entry.server).map((entry) => entry.track.id) : []),
    [baseUrl, catalog, online],
  );

  // 表に出す曲：アルバムを開いていれば、そのアルバムの曲だけ
  // 並べ替えは「曲」の一覧だけ（プレイリストは並び順に意味があり、アルバムは収録順が自然なため）
  const sortable = source === "songs";
  const artists = useMemo(() => (source === "artists" ? groupArtists(visible, albumArtistsOnly, search) : []), [source, visible, albumArtistsOnly, search]);
  const genres = useMemo(() => (source === "genres" ? groupGenres(visible) : []), [source, visible]);
  // 曲ごとの、最後に聴いた時刻（ミリ秒。30 秒以上聴いた回だけ）。スマートダウンロードで、聴かなくなった曲を見分けるのに使う
  const lastHeard = useMemo(() => {
    const map = new Map<string, number>();
    for (const listen of listening.listens) {
      if (!listen.counted) continue;
      const key = trackKey(listen.track);
      if ((map.get(key) ?? 0) < listen.startedAt) map.set(key, listen.startedAt);
    }
    return map;
  }, [listening.listens]);
  const smartEntries: SavedEntry[] = useMemo(
    () => [...offlineMeta.values()].map((e) => ({ id: e.id, origin: e.origin, savedAt: e.saved_at, bytes: e.bytes })),
    [offlineMeta],
  );

  // 曲ごとの再生回数（振り返りの再生履歴から。この端末で聴いた分）。並び順の「再生回数」に使う
  const plays = useMemo(() => playCounts(listening.listens), [listening.listens]);
  const playsOf = useCallback((t: Track) => plays.get(trackKey(t)) ?? 0, [plays]);
  // アーティストのページ：歌った曲のあとに、作曲した曲を並べる
  const artistPage = useMemo(
    () => (source === "artists" && artistKey !== null ? artistPageTracks(visible, artistKey, !!detail.artistAlbumOnly) : null),
    [source, artistKey, visible, detail.artistAlbumOnly],
  );
  const composedFrom = album === null ? artistPage?.composedFrom ?? null : null;
  const shown: Track[] = useMemo(() => {
    if (searchPage && !search) return [];
    if (album !== null) return visible.filter((t) => `${t.albumArtist}\u0000${t.album}` === album.key);
    if (artistPage) return artistPage.tracks;
    if (source === "genres" && genreKey !== null) return visible.filter((t) => t.genre === genreKey);
    return sortable ? sortTracks(visible, sort, playsOf) : visible;
  }, [searchPage, search, visible, album, artistPage, source, genreKey, sortable, sort, playsOf]);
  const shownIds = useMemo(() => shown.map((t) => t.id), [shown]);
  // 一覧（タイル）を出すか：アルバムなどで、個別の詳細を開いていないとき
  const gridKind: "home" | GridKind | null =
    source === "home"
      ? "home"
      : playlistIndex ? "playlists"
      : source === "albums" && album === null
      ? "albums"
      : source === "artists" && artistKey === null
        ? "artists"
        : source === "genres" && genreKey === null
          ? "genres"
          : null;
  const showGrid = gridKind !== null;
  const browseTitle = searchPage ? t("lib.search") : source === "songs" ? t("nav.songs")
    : gridKind && gridKind !== "home" ? t(`nav.${gridKind}`) : null;

  const matchingPlaylists = useMemo(() => playlistIndex ? playlists.filter((p) =>
    p.name.normalize("NFKC").toLocaleLowerCase().includes(playlistSearch)) : [], [playlistIndex, playlistSearch, playlists]);
  const gridCount = playlistIndex ? matchingPlaylists.length
    : gridKind === "artists" ? artists.length : gridKind === "genres" ? genres.length : albums.length;
  // サーバーから読めず、端末にも控えが無くて、見せるものが何も無い状態（初めて開いたときにつながらない、など）
  const noServerAndNothing = !!serverError && !loading && !(playlistIndex ? playlistSearch : search)
    && !deviceOnly && (showGrid ? gridCount === 0 : shown.length === 0);
  // ジャケットの URL（サーバーの曲で、ジャケットがあるときだけ）
  const artOf = useCallback(
    (id: string, hasCover: boolean) => {
      const server = byId.get(id)?.server;
      return baseUrl && online && hasCover && server ? coverUrl(baseUrl, server.id, server.cover_hash ?? undefined) : null;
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
        listening: { scope: listeningScope, track: {
          id: t.id, contentHash: t.contentHash, title: t.title, artist: t.artist, album: t.album, albumArtist: t.albumArtist, genre: t.genre,
        } },
        src: () => {
          const path = localPaths.get(t.id);
          if (path) return convertFileSrc(path);
          const server = byId.get(t.id)?.server;
          if (server) return audioUrl(baseUrl, server.id, getStreamQuality()); // 鳴らすときの設定で決める
          // デモ：曲の長さだけの無音を流す（再生・一時停止・シークは本物と同じに動く）
          return URL.createObjectURL(new Blob([silentWavBytes(t.durationSec || 1)], { type: "audio/wav" }));
        },
      })),
    [artOf, baseUrl, byId, listeningScope, localPaths, playable],
  );

  // ゲームで出題に使う曲（ゲームを開いているときだけ作る。再生できる曲だけ）
  const gameTracks = useMemo<GameTrack[]>(() => source !== "game" ? [] : toQueue(tracks).map((q) => ({
    id: q.id, title: q.title, artist: q.artist, artists: artistNames(q.artist), album: q.album, genre: q.listening?.track.genre ?? "",
    durationSec: q.durationSec, art: q.art, src: q.src,
    heardAt: q.listening ? lastHeard.get(trackKey(q.listening.track)) : undefined, // アーティスト検定の「最近聴いた順」に使う
  })), [source, toQueue, tracks, lastHeard]);

  const resumeChecked = useRef(false);
  useEffect(() => {
    if (resumeChecked.current || loading || serverError || deviceError || player.current) return;
    let saved: { scope?: unknown; ids?: unknown; index?: unknown; position?: unknown; shuffled?: unknown; picked?: unknown };
    try {
      saved = JSON.parse(localStorage.getItem("mujica.resume") ?? "null");
    } catch {
      resumeChecked.current = true;
      return;
    }
    if (!saved || saved.scope !== listeningScope || !Array.isArray(saved.ids) || !saved.ids.length ||
        saved.ids.some((id) => typeof id !== "string") || typeof saved.position !== "number" ||
        !Number.isFinite(saved.position) || saved.position < 0 || typeof saved.index !== "number" ||
        !Number.isInteger(saved.index) || saved.index < 0 || saved.index >= saved.ids.length) return;
    const byTrackId = new Map(tracks.map((track) => [track.id, track]));
    const current = byTrackId.get(saved.ids[saved.index]);
    // 接続先が一時的に利用できない場合は、保存内容を残して次の読み込みを待つ。
    if (!current || !playable(current)) return;
    const restored = saved.ids.map((id) => byTrackId.get(id));
    if (restored.some((track) => !track || !playable(track))) return;
    resumeChecked.current = true;
    const picked = Array.isArray(saved.picked) ? saved.picked.filter((i): i is number => Number.isInteger(i)) : [];
    player.restoreQueue(toQueue(restored as Track[]), saved.index, saved.position, saved.shuffled === true, picked);
  }, [loading, serverError, deviceError, listeningScope, tracks, playable, player.current, player.restoreQueue, toQueue]);

  // 一覧の i 番目から再生する（同じ曲を選び直したときも、頭から流し直す）
  function playFrom(list: Track[], i: number) {
    const track = list[i];
    if (!track) return;
    if (!playable(track)) {
      setNotice(t("lib.cantPlayHere"));
      return;
    }
    player.requestQueue(toQueue(list), list.slice(0, i).filter(playable).length);
  }

  function playFirst(list: Track[]) {
    const index = list.findIndex(playable);
    if (index >= 0) playFrom(list, index);
    else setNotice(t("lib.nothingPlayable"));
  }

  const trackById = useMemo(() => new Map(tracks.map((track) => [track.id, track])), [tracks]);
  const trackForMemory = (memory: TrackMemory) => trackById.get(resolveMemory(memory) ?? "");
  const canReplay = (memory: TrackMemory) => {
    const track = trackForMemory(memory);
    return !!track && playable(track);
  };

  function playInOrder(list: Track[], reasons?: ReadonlyMap<string, string>) {
    const items = toQueue(list).map((item) => {
      const discoveryReason = reasons?.get(item.id);
      return discoveryReason ? { ...item, discoveryReason } : item;
    });
    if (items.length) player.requestQueue(items, 0, "straight");
    else setNotice(t("lib.nothingPlayable"));
  }

  const openPastLists = () => setSource("reflection", { detail: { reflectionTab: "past" } });
  const currentList = playlists.find(({ id }) => id === "personal-current");
  const currentTracks = useMemo(() => playlistTracks(tracks, currentList?.track_ids ?? []), [tracks, currentList]);
  const discoveryAvailable = source === "home" || playlist?.scope === "personal";
  const playableForDiscovery = useMemo(() => discoveryAvailable ? tracks.filter(playable) : [], [discoveryAvailable, tracks, playable]);
  const discovery = useMemo(() => source === "home" && listening.ready ? homeDiscovery(playableForDiscovery, listening.listens) : null,
    [source, playableForDiscovery, listening.ready, listening.listens]);
  const mixBase = useMemo(() => source === "home" ? currentTracks
    : playlist?.scope === "personal" ? playlistTracks(tracks, playlist.track_ids) : [], [source, currentTracks, playlist, tracks]);
  const mixable = useMemo(() => listening.ready && mixBase.some(playable) && outsidePlaylist(playableForDiscovery, mixBase).length > 0,
    [listening.ready, mixBase, playable, playableForDiscovery]);

  function playMixed() {
    const base = mixBase.filter(playable);
    const candidates = discoveryTracks(mixBase, playableForDiscovery, listening.listens,
      playlists.filter(({ scope }) => scope !== "personal").map(({ track_ids }) => track_ids));
    const { queue, added } = mixDiscovery(base, candidates);
    playInOrder(queue, new Map(added.map(({ track, reason }) => [track.id, reason])));
    if (queue.length) setNotice(added.length
      ? `${t("lib.discoveryNote", { title: added[0].track.title, reason: added[0].reason })}${added.length > 1 ? t("lib.discoveryMore", { count: added.length - 1 }) : ""}`
      : t("lib.playThisList"));
  }

  // 曲の行までスクロールし、少しのあいだ光らせる。行が無ければ何もしない（false を返す）
  function scrollToRow(id: string): boolean {
    // 表の行、または「曲」のタイル表示のタイル
    const row = document.querySelector<HTMLElement>(`tr[data-id="${CSS.escape(id)}"], .lib-song-tile[data-id="${CSS.escape(id)}"]`);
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
    setSelMenu(null); // 帯のメニューも閉じる（残すと、次に選んだときに勝手に開く）
    anchorRef.current = null;
  }, [source, search, deviceOnly, albumKey, artistKey, genreKey, baseUrl]);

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
  }, [source, search, sort, albumKey, artistKey, genreKey, deviceOnly, baseUrl, detail.artistAlbumOnly]);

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
    if (reveal.detail) {
      pendingReveal.current = null;
      detailTitle.current?.focus({ preventScroll: true });
      // 検索や端末フィルターで再生中の曲が隠れているときだけ絞り込みを解除する。
      if (!shown.some((t) => t.id === reveal.id)) {
        setQuery("");
        setSettledQuery("");
        setLibraryScope("all");
      }
      return;
    }
    pendingReveal.current = reveal.id;
    if (!isShell && shown.some((t) => t.id === reveal.id) && !showGrid) return;
    setQuery("");
    setSettledQuery("");
    setSource("songs");
    // 合図（reveal）が変わったときだけ動かす。一覧が変わるたびには動かさない
  }, [reveal]);

  // 探していた曲が表に出たら、その行まで描いてからスクロールする
  useEffect(() => {
    const id = pendingReveal.current;
    if (id === null || showGrid || isShell) return;
    const at = shown.findIndex((t) => t.id === id);
    if (at < 0) return;
    if (at >= rowLimit) {
      setRowLimit(at + ROW_STEP);
      return;
    }
    pendingReveal.current = null;
    // 表が描かれてから動かす
    window.requestAnimationFrame(() => scrollToRow(id));
  }, [reveal, shown, showGrid, rowLimit, source]);

  // タイルで見せている一覧の種類（アルバム・アーティスト・ジャンルのタイル、または「曲」のタイル表示）
  const groupKind: GridKind | null = gridKind === "home" ? null : gridKind;
  // 検索・絞り込み・並べ替えで中身が変わったら、一覧を一番上から見せる（下にスクロールしたままだと、結果が遥か上に出て見えない）。
  // ページを移ったとき（ページの値が変わったとき）は動かさず、App が覚えた位置に戻すのに任せる
  useScrollTopOnFilter(
    rootRef,
    JSON.stringify([source, albumKey, artistKey, genreKey]),
    JSON.stringify([search, playlistSearch, libraryScope, sort, groupKind ? groupSort[groupKind] : null, albumArtistsOnly, !!detail.artistAlbumOnly]),
  );
  // ページ（開いている一覧・プレイリスト・アルバムなど）が変わったら、開いていたメニューと欄を閉じる。
  // Library は画面を移っても残るので、閉じないと、メニューの項目が移った先のプレイリストに効いてしまう
  // （戻るキーで別のプレイリストに戻ってから「プレイリストから外す」を押すと、確認なしで別のプレイリストの曲が消える、など）
  const pageKey = JSON.stringify([source, albumKey, artistKey, genreKey]);
  useEffect(() => {
    setMenu(null);
    setCardMenu(null);
    setSelMenu(null);
    setSortMenu(null);
    setPlaylistMenu(null);
    setPicker(null);
    setRelink(null);
  }, [pageKey]);
  const songTiles = source === "songs" && viewMode.songs === "tiles";
  const groupTiles = groupKind !== null && viewMode[groupKind] === "tiles";
  const tileKind: TileKind | null = groupTiles ? groupKind : songTiles ? "songs" : null;
  // 表／タイルを切り替えられるページ
  const viewKind: TileKind | null = groupKind ?? (source === "songs" ? "songs" : null);

  // まとまりの並べ替え（追加日は、まとまりの中でいちばん新しく追加された曲の日時）
  const addedOf = useCallback((ids: string[]) => ids.reduce((max, id) => {
    const at = trackById.get(id)?.addedAt ?? "";
    return at > max ? at : max;
  }, ""), [trackById]);
  // まとまりの再生回数は、中の曲の再生回数の合計
  const playsSum = useCallback((ids: string[]) => ids.reduce((sum, id) => {
    const track = trackById.get(id);
    return sum + (track ? playsOf(track) : 0);
  }, 0), [trackById, playsOf]);
  const sortedAlbums = useMemo(() => sortGroups(albums, groupSort.albums, {
    name: (a) => a.title, artist: (a) => a.artist, added: (a) => addedOf(a.trackIds), count: (a) => a.trackIds.length, plays: (a) => playsSum(a.trackIds),
  }), [albums, groupSort.albums, addedOf, playsSum]);
  const sortedArtists = useMemo(() => sortGroups(artists, groupSort.artists, {
    name: (a) => a.name, added: (a) => addedOf(a.trackIds), count: (a) => a.trackIds.length, plays: (a) => playsSum(a.trackIds),
  }), [artists, groupSort.artists, addedOf, playsSum]);
  const sortedGenres = useMemo(() => sortGroups(genres, groupSort.genres, {
    name: (g) => g.genre, added: (g) => addedOf(g.trackIds), count: (g) => g.trackIds.length, plays: (g) => playsSum(g.trackIds),
  }), [genres, groupSort.genres, addedOf, playsSum]);

  const tracksOf = useCallback((trackIds: string[]) => trackIds.flatMap((id) => {
    const track = trackById.get(id);
    return track ? [track] : [];
  }), [trackById]);

  // 表とタイルが使う並びでグループをたどり、各グループ内の曲順も保つ。
  const groups = gridKind === "albums" ? sortedAlbums : gridKind === "artists" ? sortedArtists
    : gridKind === "genres" ? sortedGenres : null;
  const collectionTracks = useMemo(() => groups ? tracksOf([...new Set(groups.flatMap(({ trackIds }) => trackIds))]) : shown,
    [groups, shown, tracksOf]);
  const playableCount = useMemo(() => collectionTracks.filter(playable).length, [collectionTracks, playable]);

  // まだキューが無ければ、下のプレーヤーからも今の一覧を再生できる。
  useEffect(() => {
    player.setIdleQueue(isShell || source === "playlists" ? [] : toQueue(collectionTracks));
  }, [player.setIdleQueue, source, toQueue, collectionTracks]);

  function playCollection(action: CollectionAction, list: Track[] = collectionTracks) {
    const items = toQueue(list);
    if (items.length === 0) return;
    if (action === "shuffle") {
      player.requestQueue(items, Math.floor(Math.random() * items.length), "shuffle");
    } else if (action === "play" || !player.current) {
      player.requestQueue(items, 0, "straight");
    } else if (action === "next") {
      player.playNext(items);
      setNotice(t("lib.queuedNext", { count: items.length }));
    } else {
      player.addToQueue(items);
      setNotice(t("lib.queuedEnd", { count: items.length }));
    }
  }

  const sortedPlaylists = useMemo(() => sortGroups(matchingPlaylists, groupSort.playlists, {
    name: (p) => p.name, added: (p) => p.created_at, count: (p) => p.track_ids.length,
  }), [matchingPlaylists, groupSort.playlists]);
  // プレイリストのページは 2 段に分ける。上：最初からあるもの（マイブーム・マイベスト）。いつも先頭で、並び順の影響を受けない。
  // 下：自分で作ったもの。並び順はこちらだけに効く（検索は両方に効く）
  const pinnedPlaylists = useMemo(() => matchingPlaylists.filter((p) => p.scope === "personal"), [matchingPlaylists]);
  const madePlaylists = useMemo(() => sortedPlaylists.filter((p) => p.scope !== "personal"), [sortedPlaylists]);

  // タイルのキー → そのまとまりの曲（タイルを選ぶと、その曲をまとめて選ぶ）
  const tileTracks = useMemo(() => new Map<string, string[]>(
    groupKind === "artists" ? artists.map((a) => [a.name, a.trackIds])
      : groupKind === "genres" ? genres.map((g) => [g.genre, g.trackIds])
        : groupKind === "albums" ? albums.map((a) => [a.key, a.trackIds])
          : groupKind === "playlists" ? matchingPlaylists.map((p) => [p.id, p.track_ids]) : [],
  ), [groupKind, albums, artists, genres, matchingPlaylists]);

  function selectTiles(keys: string[]) {
    setSelectedTiles(new Set(keys));
    setSelected(new Set(keys.flatMap((key) => tileTracks.get(key) ?? [])));
  }
  // ⌘ / Ctrl を押しながらタイルを押すと、開かずに、選ぶ／外す
  function toggleTile(e: MouseEvent, key: string) {
    if (!e.metaKey && !e.ctrlKey) return;
    e.preventDefault();
    e.stopPropagation();
    const next = new Set(selectedTiles);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    selectTiles([...next]);
  }

  // 何も無いところからのドラッグで、タイルを四角で囲んで選ぶ
  const marquee = useMarquee({
    enabled: active && tileKind !== null,
    rootRef,
    getSelected: () => (songTiles ? [...selected] : [...selectedTiles]),
    onSelect: (keys) => (songTiles ? setSelected(new Set(keys)) : selectTiles(keys)),
    onClear: clearSelection,
  });

  // ページや見せ方が変わったら、選んだタイルを外す（別のページのタイルが選ばれたまま残らないように）
  useEffect(() => {
    anchorTileRef.current = null;
    setSelectedTiles(new Set());
    setSelected((cur) => (cur.size === 0 ? cur : new Set()));
    setSelMenu(null);
  }, [gridKind, viewMode, playlistSearch, search, deviceOnly]); // 検索・絞り込みで、選んだタイルが見えなくなることもある

  // 下のスライダー・ピンチ・⌘＋ホイールで変える「大きさ」：タイルならタイルの幅、表なら行の左のジャケットの大きさ。
  // 表とタイルのどちらでもスライダーが同じ場所にあり、意味のある操作になる（切り替えても何も消えない・動かない）
  const zoom: { id: string; label: string; size: number; min: number; max: number; set: (size: number) => void } | null =
    tileKind !== null
      ? { id: `tile.${tileKind}`, label: t("lib.tileSize"), size: tileSize[tileKind], min: TILE_MIN, max: TILE_MAX,
        set: (size) => {
          setTileSize((cur) => ({ ...cur, [tileKind]: size }));
          writePref(`tile.${tileKind}`, size);
        } }
      : viewKind !== null
        ? { id: `thumb.${viewKind}`, label: t("lib.thumbSize"), size: thumbSize[viewKind], min: THUMB_MIN, max: THUMB_MAX,
          set: (size) => {
            setThumbSize((cur) => ({ ...cur, [viewKind]: size }));
            writePref(`thumb.${viewKind}`, size);
          } }
        : null;

  // 大きさを、⌘ / Ctrl＋ホイールと、トラックパッドのピンチでも変える（デスクトップの定番の操作）。
  // Mac の WebView（WebKit）はピンチを gesture のイベントで、ほかは Ctrl 付きのホイールで知らせるので、両方を受ける
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  useEffect(() => {
    if (!active || zoom === null) return;
    const scroller = rootRef.current?.closest<HTMLElement>(".content");
    if (!scroller) return;
    // 細かい動き（ゆっくりのピンチ）は 4px 刻みの丸めで消えてしまうので、丸める前の値を足し込んでおく
    let raw = zoomRef.current?.size ?? 0;
    const apply = (next: number) => {
      const z = zoomRef.current;
      if (!z) return;
      raw = Math.min(z.max, Math.max(z.min, next));
      const size = clampSize(raw, z.min, z.max);
      if (size !== z.size) z.set(size);
    };
    // スライダーなどで変わっていたら、足し込みを今の大きさに合わせ直す
    const current = () => {
      const z = zoomRef.current;
      if (z && Math.abs(raw - z.size) >= 4) raw = z.size;
      return raw;
    };
    // 指 2 本のピンチ（スマホ・タブレット）。スマホ幅のタイルは列の数を、それ以外は大きさを変える
    let fingers: { distance: number; size: number; cols: number } | null = null;
    const spread = (list: TouchList) => Math.hypot(list[0].clientX - list[1].clientX, list[0].clientY - list[1].clientY);
    const columnsNow = () => {
      const grid = rootRef.current?.querySelector(".lib-albums");
      return grid ? getComputedStyle(grid).gridTemplateColumns.split(" ").length : 0;
    };
    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 2) return;
      const cols = tileKind !== null && scroller.closest(".app.mobile") ? columnsNow() : 0;
      fingers = { distance: spread(e.touches), size: current(), cols };
    };
    const onTouchMove = (e: TouchEvent) => {
      if (!fingers || e.touches.length !== 2) return;
      e.preventDefault();
      const scale = spread(e.touches) / fingers.distance;
      if (fingers.cols && tileKind !== null) {
        const next = pinchColumns(fingers.cols, scale);
        setTileCols((cur) => (cur[tileKind] === next ? cur : { ...cur, [tileKind]: next }));
        writePref(`cols.${tileKind}`, next);
      } else apply(fingers.size * scale);
    };
    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) fingers = null;
    };
    let pinching = false; // gesture のイベントでピンチ中（同じ動きの Ctrl 付きホイールは無視する）
    let pinchBase = 0; // ピンチを始めたときの大きさ
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return; // ふつうのホイールは、そのままスクロール
      e.preventDefault();
      const z = zoomRef.current;
      // 1 目盛りの量は、範囲の広さに合わせる（タイルは 12px、ジャケットはそれより小さく）
      if (!pinching && z) apply(current() + wheelTileStep(e.deltaY) * ((z.max - z.min) / (TILE_MAX - TILE_MIN)));
    };
    // gesture のイベントは WebKit だけのもの（型が無いので、使う scale だけを読む）
    const onGestureStart = (e: Event) => {
      e.preventDefault();
      pinching = true;
      pinchBase = current();
    };
    const onGestureChange = (e: Event) => {
      e.preventDefault();
      if (fingers) return; // 指の操作は、上の touch のイベントで受け取っている
      apply(pinchBase * ((e as Event & { scale?: number }).scale ?? 1));
    };
    const onGestureEnd = (e: Event) => {
      e.preventDefault();
      pinching = false;
    };
    scroller.addEventListener("wheel", onWheel, { passive: false });
    scroller.addEventListener("gesturestart", onGestureStart);
    scroller.addEventListener("gesturechange", onGestureChange);
    scroller.addEventListener("gestureend", onGestureEnd);
    scroller.addEventListener("touchstart", onTouchStart, { passive: true });
    scroller.addEventListener("touchmove", onTouchMove, { passive: false });
    scroller.addEventListener("touchend", onTouchEnd, { passive: true });
    scroller.addEventListener("touchcancel", onTouchEnd, { passive: true });
    return () => {
      scroller.removeEventListener("touchstart", onTouchStart);
      scroller.removeEventListener("touchmove", onTouchMove);
      scroller.removeEventListener("touchend", onTouchEnd);
      scroller.removeEventListener("touchcancel", onTouchEnd);
      scroller.removeEventListener("wheel", onWheel);
      scroller.removeEventListener("gesturestart", onGestureStart);
      scroller.removeEventListener("gesturechange", onGestureChange);
      scroller.removeEventListener("gestureend", onGestureEnd);
    };
  }, [active, zoom?.id]);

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
    if (!active || isShell) return;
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
  }, [active, showGrid, shownIds, source]);

  // 選んだプレイリストを、キーで削除する（確認の窓を出す。曲そのものは消えない）。
  //   Mac：⌘⌫（macOS の「ゴミ箱に入れる」と同じ。⌫ だけでは、うっかり押したときにも反応するため ⌘ と組み合わせる）
  //   Windows：Delete（Windows の定番）
  // 1 つだけ選んでいるときも効く。マイブーム・マイベストは消せないので、選んでいても数えない
  useEffect(() => {
    if (!active || nowOpen || groupKind !== "playlists" || selectedTiles.size === 0) return;
    const onKey = (e: KeyboardEvent) => {
      const pressed = IS_MAC
        ? e.key === "Backspace" && e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey
        : e.key === "Delete" && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey;
      if (!pressed) return;
      const el = e.target as HTMLElement | null;
      if (el?.closest("input, textarea, select") || el?.isContentEditable) return; // 入力欄では、文字を消す操作のまま
      if (document.querySelector("[aria-modal='true']")) return; // 小さな窓が開いているあいだは受け取らない
      const deletable = playlists.filter((p) => selectedTiles.has(p.id) && p.scope !== "personal");
      if (deletable.length === 0 || busy) return;
      e.preventDefault();
      setConfirmDeleteMany(deletable);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, nowOpen, groupKind, selectedTiles, playlists, busy]);

  // 「/」か ⌘F（Windows は Ctrl+F）で検索欄へ（隠れているあいだは受け取らない）
  useEffect(() => {
    if (!active || isShell) return;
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
  }, [active, source]);

  // ===== プレイリスト =====

  // プレイリストの曲を保存し、一覧の表示も更新する
  async function saveTracks(plist: LibraryPlaylist, trackIds: string[], done: string): Promise<boolean> {
    if (busy || loading || !plist.writable) return false;
    setBusy(true);
    try {
      await api.setPlaylistTracks(plist, trackIds);
      setNotice(done);
      return true;
    } catch (e) {
      setNotice(t("lib.changeFailed", { error: describeError(String(e)) }));
      return false;
    } finally {
      setBusy(false);
    }
  }

  // 曲を、プレイリストの末尾に足す
  function addTo(plist: LibraryPlaylist, id: string) {
    if (plist.scope === "personal") {
      void addToPersonalList(plist.id, [id]);
      return;
    }
    const next = appendTrackId(plist.track_ids, id);
    if (next === null) {
      setNotice(t("lib.alreadyIn", { name: plist.name }));
      return;
    }
    void saveTracks(plist, next, t("lib.addedTo", { name: plist.name }));
  }

  async function addToPersonalList(id: string, ids: string[]) {
    try {
      setNotice(await addToPlaylist(id, ids));
    } catch (error) {
      setNotice(t("sidebar.addFailed", { error: describeError(String(error)) }));
    }
  }

  // 表示中のプレイリストで、曲を 1 つ上（-1）か下（+1）に動かす
  function moveInPlaylist(id: string, dir: -1 | 1) {
    if (!playlist) return;
    const next = moveTrackId(playlist.track_ids, id, dir);
    if (next === null) return;
    void saveTracks(playlist, next, t("lib.reordered"));
  }

  // ===== ドラッグ =====
  // 曲の行はどの一覧でもドラッグできる。プレイリストのタブに落とすと、そのプレイリストに追加する。
  // プレイリストを見ているときは、行の間に落とすと並べ替える。
  const draggable = !busy && !TOUCH; // 指の端末の長押しは「選ぶ」に使う

  function endDrag() {
    setDragIds([]);
    stopReorder.current?.();
    stopReorder.current = null;
  }

  function reorderTrack(row: HTMLTableRowElement, id: string, event: { clientX: number; clientY: number; dataTransfer: DataTransfer }) {
    if (!playlist?.writable || busy || loading) return;
    const scroller = row.closest<HTMLElement>(".content");
    if (!scroller) return;
    stopReorder.current?.();
    stopReorder.current = startDragReorder(row, scroller, event, (target, after) => {
      const next = moveTrackIdTo(playlist.track_ids, id, target, after);
      if (!next) return;
      setPendingReorder({ playlistId: playlist.id, ids: next });
      void saveTracks(playlist, next, t("lib.reordered")).finally(() => setPendingReorder(null));
    });
  }

  // ===== まとめての操作（⌘ / Shift を押しながらのクリックで選んだ曲） =====

  // 選んだ曲（表の並びの順）
  const selectedIds = useMemo(() => shownIds.filter((id) => selected.has(id)), [shownIds, selected]);

  function clearSelection() {
    setSelected(new Set());
    setSelectedTiles(new Set());
    setPicker(null);
    setSelMenu(null);
  }

  // 行のクリック：⌘ なら選ぶ／外す、Shift なら起点からここまでを選ぶ、何も押していなければその 1 曲だけを選ぶ。
  // 再生はダブルクリック（か Enter、行頭の再生ボタン）。曲の一覧の定番の操作に合わせている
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

  // 指の端末：1 回押すと再生、長押しで選ぶ。選んでいるあいだは、押すと追加・解除
  const longPress = useLongPress();
  const toggleIn = (id: string) => (cur: Set<string>) => {
    const next = new Set(cur);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  };

  function tapRow(e: MouseEvent, id: string, i: number) {
    if (!TOUCH) {
      clickRow(e, id);
      return;
    }
    if (longPress.consumed() || (e.target as HTMLElement).closest("button, a, input")) return;
    if (selected.size > 0) setSelected(toggleIn(id));
    else if (playingId !== id) playFrom(shown, i);
    else if (!player.isPlaying) player.toggle();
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
    if (plist.scope === "personal") {
      void addToPersonalList(plist.id, ids);
      return;
    }
    if (ids.length === 1) {
      addTo(plist, ids[0]);
      return;
    }
    const next = appendTrackIds(plist.track_ids, ids);
    if (next === null) {
      setNotice(t("lib.allAlreadyIn", { name: plist.name }));
      return;
    }
    void saveTracks(plist, next, t("lib.addedCount", { name: plist.name, count: next.length - plist.track_ids.length }));
  }

  // 選んだ曲を、表示中のプレイリストから外す
  function removeSelectedFromPlaylist() {
    if (!playlist?.writable || busy || loading) return;
    const next = withoutTrackIds(playlist.track_ids, selectedIds);
    if (next === null) return;
    void saveTracks(playlist, next, t("lib.removedCount", { name: playlist.name, count: playlist.track_ids.length - next.length }));
    clearSelection();
  }

  // 選択中の曲だけを、開いているプレイリストから外す。
  useEffect(() => {
    if (!active || nowOpen || !playlist?.writable || busy || loading || !selectedIds.length || dragIds.length) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || e.isComposing || e.altKey || e.ctrlKey || e.shiftKey) return;
      const pressed = (e.key === "Delete" && !e.metaKey) || (IS_MAC && e.key === "Backspace" && e.metaKey);
      if (!pressed) return;
      const el = e.target;
      if (el instanceof HTMLElement && (el.isContentEditable || el.closest("input, textarea, select, [role='textbox'], [role='combobox']"))) return;
      if (document.querySelector("dialog[open], [aria-modal='true'], [role='menu']")) return;
      e.preventDefault();
      removeSelectedFromPlaylist();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, nowOpen, playlist, busy, loading, selectedIds, dragIds.length]);

  // 選んだ曲を再生キューへ（next が真なら次に再生、偽ならキューの最後）
  function queueSelected(next: boolean) {
    const items = toQueue(shown.filter((t) => selected.has(t.id)));
    if (!items.length) {
      setNotice(t("lib.selectionUnplayable"));
      return;
    }
    if (next) player.playNext(items);
    else player.addToQueue(items);
    setNotice(t(next ? "lib.queuedNext" : "lib.queuedEnd", { count: items.length }));
    clearSelection();
  }

  // 表示中のプレイリストから、曲を外す（曲そのものはライブラリに残る）
  function removeFromPlaylist(id: string) {
    if (!playlist) return;
    const next = withoutTrackId(playlist.track_ids, id);
    if (next === null) return;
    void saveTracks(playlist, next, t("lib.removedFrom", { name: playlist.name }));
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
      setNotice(t("sidebar.renamed", { name: renameText.trim() }));
    } catch (e) {
      setNotice(t("sidebar.renameFailed", { error: describeError(String(e)) }));
    } finally {
      setBusy(false);
    }
  }

  // 表示中のプレイリストを削除する（確認の窓で「削除」を押したとき。曲そのものは消えない）
  async function deleteCurrent() {
    setConfirmDelete(false);
    if (!playlist || busy) return;
    setBusy(true);
    const snapshot = snapshotForDopa(document.querySelector(".lib-head")); // D.P.G.K.モード：消える前の見出しを写し取る
    try {
      await api.deletePlaylist(playlist);
      burstDopaGlitter({ kind: "remove", snapshot });
      setSource("playlists", { replace: true }); // 消したプレイリストのページが、戻る先に残らないよう置き換える
      setNotice(t("sidebar.deleted", { name: playlist.name }));
    } catch (e) {
      setNotice(t("sidebar.deleteFailed", { error: describeError(String(e)) }));
    } finally {
      setBusy(false);
    }
  }

  // 選んだプレイリストを、まとめて削除する（確認の窓で「削除」を押したとき。曲そのものは消えない）
  async function deleteMany(list: LibraryPlaylist[]) {
    setConfirmDeleteMany(null);
    if (busy) return;
    setBusy(true);
    let done = 0;
    let firstError: unknown = null;
    try {
      // 1 つずつ消す（プレイリストの書き換えは、同時に 1 つだけにしている）
      // D.P.G.K.モード：消える前のタイルを写し取っておき、消せたものから順に崩して見せる
      const snapshots = new Map(list.map((p) => [p.id, snapshotForDopa(document.querySelector(`[data-tile-key="${CSS.escape(p.id)}"]`))]));
      for (const p of list) {
        try {
          await api.deletePlaylist(p);
          burstDopaGlitter({ kind: "remove", snapshot: snapshots.get(p.id) });
          done += 1;
        } catch (e) {
          firstError ??= e;
        }
      }
      clearSelection();
      setNotice(firstError
        ? t("lib.deletedPartial", { done, rest: list.length - done, error: describeError(String(firstError)) })
        : t("lib.deletedMany", { count: done }));
    } finally {
      setBusy(false);
    }
  }

  // ===== 曲ごとの操作 =====

  // 端末に保存済みの曲を読む（Tauri の外では読めないので、空のまま）
  async function refreshOffline() {
    const read = ++offlineRead.current;
    const entries = await offlineEntries().catch(() => [] as OfflineEntry[]);
    if (read !== offlineRead.current) return;
    setOffline(Object.fromEntries(entries.map((e) => [e.id, e.path])));
    setOfflineMeta(new Map(entries.map((e) => [e.id, e])));
  }

  // 一括保存は１曲ずつ行い、途中で失敗しても保存済みの曲を使えるようにする。
  // 進み具合は、画面右下のパネル（DownloadPanel）に、曲ごとに出す。「中止」で、今の曲は途中でやめ、残りは始めない
  // force：保存済みの曲も、今の品質で入れ直す（設定の「データ」から。自分で保存したか自動かは、そのまま引き継ぐ）
  async function saveOffline(ids: string[], options: { force?: boolean } = {}) {
    if (offlineLock.current || !baseUrl) return;
    const quality = getDownloadPreferences().quality;
    const pending = [...new Set(ids)].flatMap((id) => {
      const remoteId = options.force ? (downloadedIds.get(id)?.[0] ?? byId.get(id)?.server?.id) : downloadSources.get(id);
      const track = byId.get(id)?.track;
      const origin = options.force && remoteId ? (offlineMeta.get(remoteId)?.origin ?? "manual") : "manual";
      return remoteId ? [{ id, remoteId, origin, title: track?.title?.trim() || t("unset.title"), artist: track?.artist?.trim() || "" }] : [];
    });
    if (!pending.length) return;
    offlineLock.current = true;
    cancelRequested.current = false;
    const work = { ids: new Set(pending.map(({ id }) => id)), completed: 0, total: pending.length, downloading: true };
    setOfflineWork(work);
    setBatch(newBatch(pending));
    let completed = 0;
    // 前の「中止」の合図が残っていると、すぐ止まってしまうので、始める前に下ろす
    await resetDownloadCancel().catch(() => {});
    // 曲ごとの進み具合（届いたバイト数）を受け取る
    const unlisten = await onDownloadProgress((p) => setBatch((b) => b && progressItem(b, p.id, p.received, p.total))).catch(() => null);
    try {
      for (const item of pending) {
        if (cancelRequested.current) break;
        setBatch((b) => b && startItem(b, item.id));
        try {
          await downloadTrack(baseUrl, item.remoteId, { quality, origin: item.origin });
          setBatch((b) => b && finishItem(b, item.id, "done"));
        } catch (error) {
          const message = String(error);
          if (message.includes(DOWNLOAD_CANCELLED)) {
            setBatch((b) => b && finishItem(b, item.id, "cancelled"));
            break;
          }
          setBatch((b) => b && finishItem(b, item.id, "failed", message));
        }
        completed += 1;
        setOfflineWork({ ...work, completed });
      }
      // 中止したら、まだ始めていない曲を「中止」にする
      setBatch((b) => b && cancelRest(b));
      await refreshOffline();
    } finally {
      unlisten?.();
      setBatch((b) => b && { ...b, cancelling: false, finished: true });
      offlineLock.current = false;
      setOfflineWork(null);
    }
  }

  // お気に入り・スター付きのリストの顔（ほかのプレイリストは null）。いろいろなアルバムの曲が入るので、
  // ホームのカードと同じように、何種類もあればジャケットを重ね、1 種類ならその絵、絵が無いときだけハートと星にする。
  // small は表の行の小さな絵（重ねると見えないので 1 枚にする）
  function markCover(id: string, trackIds: string[], small = false) {
    const mark = id === MARK_LISTS.like ? "like" : id === MARK_LISTS.star ? "star" : null;
    if (!mark) return null;
    const kinds = new Map<string, string>(); // 絵の見分け → 曲の id
    for (const trackId of trackIds) {
      const track = trackById.get(trackId);
      if (track?.hasCover && !kinds.has(track.coverHash ?? track.id)) kinds.set(track.coverHash ?? track.id, track.id);
    }
    const covers = pickCovers([...kinds.values()], coverSeed.seed, mark).map((trackId) => artOf(trackId, true)).filter((url): url is string => url !== null);
    if (!covers.length) {
      return { stacked: false, node: <span className={`mark-art mark-${mark}`}>{mark === "like" ? <HeartIcon filled /> : <StarIcon filled />}</span> };
    }
    if (small || covers.length === 1) {
      return { stacked: false, node: <img src={coverAt(covers[0], small ? 160 : 480)} alt="" loading="lazy" draggable={false} /> };
    }
    const layout = stackLayout(covers.length, coverSeed.seed, mark);
    return {
      stacked: true,
      node: covers.map((src, depth) => ({ src, depth, card: layout[depth] })).reverse().map(({ src, depth, card }) => (
        <span key={src} className={depth === 0 ? "lib-stack-card front" : "lib-stack-card"}
          style={{
            "--depth": depth,
            "--left": `${card.left * 100}%`, "--bottom": `${card.bottom * 100}%`, "--size": `${card.size * 100}%`,
            "--tilt": `${card.tilt}deg`,
          } as CSSProperties}>
          <img src={coverAt(src, 480)} alt="" loading="lazy" draggable={false} />
        </span>
      )),
    };
  }

  // プレイリストの見出しの「…」のメニュー（管理の操作。押すと窓が出るものには「…」を付ける）
  function playlistMenuEntries(): MenuEntry[] {
    if (!playlist) return [];
    const entries: MenuEntry[] = [];
    // 前の「新しいリストに切り替える」で残した過去の選曲は、振り返りで見られる
    if (playlist.id === "personal-current" && listening.profile.past.length) {
      entries.push({ kind: "item", label: t("lib.viewPast"), onSelect: openPastLists });
    }
    if (playlist.connected) {
      if (entries.length) entries.push({ kind: "divider" });
      entries.push(
        { kind: "item", label: t("sidebar.rename"), disabled: busy || renaming, onSelect: () => {
          setRenameText(playlist.name);
          setRenaming(true);
        } },
        { kind: "item", label: t("lib.deletePlaylistMenu"), danger: true, disabled: busy, onSelect: () => setConfirmDelete(true) },
      );
    }
    return entries;
  }

  // まとまりの並び順を変えて、覚えておく
  function setGroupSortFor(kind: GridKind, next: GroupSort) {
    setGroupSort((all) => ({ ...all, [kind]: next }));
    writePref(`sort.${kind}`, next);
  }

  // 表の行のクリック：⌘ なら選ぶ／外す、Shift なら起点からここまで、何も押していなければその 1 つだけ（曲の表と同じ）
  function clickGroupRow(e: MouseEvent, key: string, order: string[]) {
    if (e.metaKey || e.ctrlKey) {
      const next = new Set(selectedTiles);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      selectTiles([...next]);
      anchorTileRef.current = key;
      return;
    }
    if (e.shiftKey && anchorTileRef.current) {
      selectTiles(rangeIds(order, anchorTileRef.current, key));
      return;
    }
    selectTiles([key]);
    anchorTileRef.current = key;
  }

  // 一覧で使うプレイリストのジャケットは、中にある曲のうち画像を読める最初のもの。
  function playlistArt(ids: string[]) {
    for (const id of ids) {
      const art = artOf(id, trackById.get(id)?.hasCover === true);
      if (art) return art;
    }
    return null;
  }

  // まとまりの表に出す行と列
  function groupTableModel(kind: GridKind): { rows: GroupRow[]; titleLabel: string; columns: GroupColumn[]; thumbShape: "square" | "round"; dividerBefore?: { key: string; label: string; extra?: ReactNode } } {
    const secOf = (ids: string[]) => ids.reduce((sum, id) => sum + (trackById.get(id)?.durationSec ?? 0), 0);
    // 追加日は日付だけ（「2026/11/26」）
    const dateOf = (ids: string[]) => addedOf(ids).slice(0, 10).replace(/-/g, "/");
    const common = (ids: string[]) => ({
      count: t("common.songCount", { count: ids.length }),
      time: formatTotal(secOf(ids)),
      added: dateOf(ids),
      plays: playsSum(ids) > 0 ? t("lib.playsCount", { count: playsSum(ids) }) : "—",
    });
    const cols: Record<string, GroupColumn> = {
      artist: { id: "artist", label: t("sort.artist"), className: "c-artist", sortKey: "artist" },
      albums: { id: "albums", label: t("sort.album"), className: "c-small c-albums-count" },
      count: { id: "count", label: t("sort.count"), className: "c-small c-count", sortKey: "count" },
      time: { id: "time", label: t("lib.totalTime"), className: "c-small c-total-time" },
      added: { id: "added", label: t("sort.added"), className: "c-date", sortKey: "added" },
      plays: { id: "plays", label: t("sort.plays"), className: "c-small c-plays", sortKey: "plays" },
    };
    if (kind === "playlists") {
      return {
        titleLabel: t("nav.playlists"),
        thumbShape: "square",
        columns: [cols.count, cols.time, { ...cols.added, label: t("sort.created") }],
        // 作ったプレイリストの 1 つめの上に、見出しの行を入れる。並び順はここに置く（並び順が効くのは、この下の行だけなので、
        // 効く範囲のすぐ上に置く。ページ名の横だと、最初からある 2 つも並べ替わるように見える）
        dividerBefore: madePlaylists.length ? { key: madePlaylists[0].id, label: madePlaylistsLabel(), extra: sortControl } : undefined,
        rows: [...pinnedPlaylists, ...madePlaylists].map((p) => {
          const art = playlistArt(p.track_ids);
          return { key: p.id, title: p.name, trackIds: p.track_ids,
            thumb: markCover(p.id, p.track_ids, true)?.node ?? (art ? <img src={coverAt(art, 160)} alt="" loading="lazy" draggable={false} /> : <PlaylistIcon />),
            cells: { ...common(p.track_ids), added: p.created_at.slice(0, 10).replace(/-/g, "/") } };
        }),
      };
    }
    if (kind === "albums") {
      return {
        titleLabel: t("sort.album"),
        thumbShape: "square",
        columns: [cols.artist, cols.count, cols.time, cols.added, cols.plays],
        rows: sortedAlbums.map((a) => {
          const art = a.coverTrackId ? artOf(a.coverTrackId, true) : null;
          return { key: a.key, title: a.title, sub: a.artist, trackIds: a.trackIds,
            thumb: art ? <img src={coverAt(art, 160)} alt="" loading="lazy" draggable={false} /> : <NoteIcon />,
            cells: { artist: a.artist, ...common(a.trackIds) } };
        }),
      };
    }
    if (kind === "artists") {
      return {
        titleLabel: t("sort.artist"),
        thumbShape: "round",
        columns: [cols.albums, cols.count, cols.time, cols.added, cols.plays],
        rows: sortedArtists.map((a) => {
          const art = a.coverTrackId ? artOf(a.coverTrackId, true) : null;
          return { key: a.name, title: a.name, trackIds: a.trackIds,
            thumb: art ? <img src={coverAt(art, 160)} alt="" loading="lazy" draggable={false} /> : <span className="group-initial">{[...a.name][0]}</span>,
            cells: { albums: t("lib.albumCountCell", { count: a.albumCount }), ...common(a.trackIds) } };
        }),
      };
    }
    return {
      titleLabel: t("sort.genre"),
      thumbShape: "square",
      columns: [cols.count, cols.time, cols.added, cols.plays],
      rows: sortedGenres.map((g) => {
        const hue = genreHue(g.genre);
        return { key: g.genre, title: g.genre || noGenre(), trackIds: g.trackIds,
          // ジャンルは、タイルと同じ色の小さな四角
          thumb: <span className={hue === null ? "group-genre none" : "group-genre"}
            style={hue === null ? undefined : ({ "--genre-hue": hue } as CSSProperties)}><NoteIcon /></span>,
          cells: common(g.trackIds) };
      }),
    };
  }

  // 設定の「データ」で「この品質で入れ直す」を押したとき：品質の違う保存を、今の品質で入れ直す（進み具合は右下のパネル）
  const redownloadRef = useRef<() => void>(() => {});
  redownloadRef.current = () => {
    const quality = getDownloadPreferences().quality;
    const ids = [...offlineMeta.values()]
      .filter((e) => e.requested !== quality) // 頼んだ品質で見る（小さくならない曲を入れ直し続けない）
      .flatMap((e) => {
        const trackId = byId.get(e.id)?.track.id;
        return trackId ? [trackId] : [];
      });
    void saveOffline(ids, { force: true });
  };
  useEffect(() => {
    if (!supportsDownloads) return;
    const redownload = () => redownloadRef.current();
    const changed = () => void refreshOffline();
    window.addEventListener("mujica:redownload", redownload);
    window.addEventListener("mujica:offline-changed", changed);
    return () => {
      window.removeEventListener("mujica:redownload", redownload);
      window.removeEventListener("mujica:offline-changed", changed);
    };
  }, [supportsDownloads]);

  // 自動で保存した曲を、自分で保存した曲にする（自動では消されなくなる）
  async function keepOffline(trackId: string) {
    for (const id of downloadedIds.get(trackId) ?? []) await setOfflineOrigin(id, "manual").catch(() => {});
    await refreshOffline();
    setNotice(t("lib.pinned"));
  }

  // 一括保存を中止する（今の曲は途中でやめ、書きかけは消える。保存済みの曲は残る）
  async function cancelOffline() {
    cancelRequested.current = true;
    setBatch((b) => b && { ...b, cancelling: true });
    await cancelDownloads().catch(() => {});
  }

  // 曲の端末の保存を消す（ライブラリや音楽フォルダには影響しない）
  async function dropOffline(trackIds: string[]) {
    const targets = trackIds.filter((id) => downloadedIds.get(id)?.length);
    if (offlineLock.current || !targets.length) return;
    offlineLock.current = true;
    setOfflineWork({ ids: new Set(targets), completed: 0, total: targets.length, downloading: false });
    try {
      for (const trackId of targets) {
        for (const id of downloadedIds.get(trackId) ?? []) await deleteOffline(id);
      }
      setNotice(targets.length === 1 ? t("lib.dlDeletedOne") : t("lib.dlDeletedMany", { count: targets.length }));
    } catch (e) {
      setNotice(t("lib.deleteFailed", { error: describeError(String(e)) }));
    } finally {
      await refreshOffline();
      offlineLock.current = false;
      setOfflineWork(null);
    }
  }

  // この端末にだけある曲を、サーバーにアップロードする（置き場所はサーバーがタグから決める）。1 曲失敗しても、残りは続ける
  async function uploadTracks(trackIds: string[]) {
    const targets = trackIds.flatMap((id) => {
      const entry = byId.get(id);
      return entry?.device && !entry.server ? [{ id, path: entry.device.path }] : [];
    });
    if (uploadLock.current || !online || !baseUrl || !targets.length) return;
    uploadLock.current = true;
    setUploading(new Set(targets.map(({ id }) => id)));
    let sent = 0;
    let failed = 0;
    for (const [i, target] of targets.entries()) {
      setNotice(t("qd.uploading", { i: i + 1, n: targets.length }));
      try {
        await uploadFile(baseUrl, "", target.path);
        sent += 1;
      } catch {
        failed += 1;
      }
    }
    setNotice(failed === 0 ? t("qd.uploaded", { count: sent }) : t("add.uploadedPartial", { count: sent, failed }));
    uploadLock.current = false;
    setUploading(new Set());
    if (sent > 0) reloadCatalog();
  }

  // この端末のライブラリに追加した曲を削除する（アップロード済みの曲は、ストリーミングで聴ける）
  async function removeFromDevice(trackIds: string[]) {
    const targets = trackIds.flatMap((id) => byId.get(id)?.device?.id ?? []);
    if (uploadLock.current || !targets.length) return;
    uploadLock.current = true;
    let removed = 0;
    try {
      for (const id of targets) {
        await removeLocalTrack(id);
        removed += 1;
      }
      setNotice(t("data.clearAllDone", { count: removed }));
    } catch (e) {
      setNotice(t("lib.deleteFailed", { error: describeError(String(e)) }));
    } finally {
      uploadLock.current = false;
      reloadCatalog();
    }
  }

  // アップロードしていない曲は、削除するとアプリで聴けなくなるので、確認する
  function askRemoveFromDevice(trackIds: string[]) {
    const ids = trackIds.filter((id) => byId.get(id)?.device);
    if (ids.some((id) => !byId.get(id)?.server)) setConfirmRemoveLocal(ids);
    else void removeFromDevice(ids);
  }

  // 曲の情報（タグなど）を、音楽フォルダのファイルから読み直す。曲の情報の窓の「ファイルから情報を更新」から使う
  async function rescan(id: string) {
    if (busy) return;
    setBusy(true);
    try {
      await api.rescanTrack(id);
      setNotice(t("lib.tagsReread"));
    } catch (e) {
      setNotice(t("lib.rereadFailed", { error: describeError(String(e)) }));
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
      setNotice(t("lib.candidatesFailed", { error: describeError(String(e)) }));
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
      setNotice(t("lib.relinked", { path }));
    } catch (e) {
      setNotice(t("lib.relinkFailed", { error: describeError(String(e)) }));
    } finally {
      setBusy(false);
    }
  }

  // 曲をライブラリから外す（メニューで二度押しして実行）。音楽フォルダのファイルは消えない
  async function removeFromLibrary(id: string) {
    if (busy) return;
    setBusy(true);
    try {
      await api.removeTrack(id);
      player.forget(id);
      setNotice(t("lib.unregistered"));
    } catch (e) {
      setNotice(t("lib.unregisterFailed", { error: describeError(String(e)) }));
    } finally {
      setBusy(false);
    }
  }

  // ===== 曲のメニュー =====

  const closeMenu = useCallback(() => {
    setMenu(null);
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
      label: t("queueChoice.next"),
      disabled: !playable(track),
      onSelect: () => {
        player.playNext(toQueue([track]));
        setNotice(t("lib.playNextNotice", { title: track.title }));
      },
    });
    add({
      kind: "item",
      label: t("lib.queueAppend"),
      disabled: !playable(track),
      onSelect: () => {
        player.addToQueue(toQueue([track]));
        setNotice(t("lib.appendNotice", { title: track.title }));
      },
    });
    add({ kind: "divider" });
    if (canMark) {
      for (const mark of ["like", "star"] as const) {
        const on = marks[mark].has(track.id);
        add({
          kind: "item",
          label: t(mark === "like" ? (on ? "mark.unlike" : "mark.like") : (on ? "mark.unstar" : "mark.star")),
          onSelect: () => void toggleMark(mark, track.id).catch((error) => setNotice(t("lib.changeFailed", { error: describeError(String(error)) }))),
        });
      }
      add({ kind: "divider" });
    }

    if (playlist !== null) {
      const i = playlist.track_ids.indexOf(track.id);
      add({ kind: "item", label: t("lib.moveUp"), disabled: busy || !playlist.writable || i <= 0, onSelect: () => moveInPlaylist(track.id, -1) });
      add({
        kind: "item",
        label: t("lib.moveDown"),
        disabled: busy || !playlist.writable || i < 0 || i >= playlist.track_ids.length - 1,
        onSelect: () => moveInPlaylist(track.id, 1),
      });
      add({ kind: "item", label: t("lib.removeFromPlaylist"), disabled: busy || !playlist.writable, onSelect: () => removeFromPlaylist(track.id) });
    }
    const others = playlists.filter((p) => p.id !== playlist?.id && !isPersonalList(p.id));
    if (others.length) {
      add({ kind: "heading", label: t("now.addToPlaylist") });
      for (const p of others) {
        const already = p.track_ids.includes(track.id);
        add({
          kind: "item",
          label: already ? t("now.alreadyAdded", { name: p.name })
            : p.scope === "server" && unsentIds.has(track.id) ? t("now.uploadAndAdd", { name: p.name }) : p.name,
          disabled: busy || !p.writable || already,
          onSelect: () => addTo(p, track.id),
        });
      }
    }

    add({ kind: "divider" });
    add({ kind: "item", label: t("lib.trackInfo"), onSelect: () => setInfo(track) });

    // この端末のライブラリに追加した曲の操作
    const entry = byId.get(track.id);
    if (supportsDownloads && entry?.device) {
      add({ kind: "divider" });
      if (!entry.server && baseUrl) {
        add({ kind: "item", label: t("lib.upload"), disabled: !online || uploading.size > 0, onSelect: () => void uploadTracks([track.id]) });
      }
      add({ kind: "item", label: t("lib.removeLocal"), danger: true, disabled: uploading.size > 0, onSelect: () => askRemoveFromDevice([track.id]) });
    }

    // ここから下はサーバーの曲だけの操作（端末のライブラリでは使えない）
    const server = entry?.server;
    if (!demo && !server) return done();
    add({ kind: "divider" });
    if (downloadedIds.has(track.id)) {
      add({ kind: "item", label: t("lib.deleteDownload"), disabled: !!offlineWork, onSelect: () => void dropOffline([track.id]) });
    } else if (downloadSources.has(track.id)) {
      add({ kind: "item", label: t("lib.saveToDevice"), disabled: !!offlineWork, onSelect: () => void saveOffline([track.id]) });
    }
    if (!demo && !online) return done();
    add({
      kind: "item",
      label: t(track.missing ? "lib.findNewLocationMissing" : "lib.findNewLocation"),
      disabled: busy,
      onSelect: () => void findCandidates(track),
    });
    add({ kind: "divider" });
    add({
      kind: "item",
      // 「…」は、押すと確認の窓が出る合図（macOS の決まり）
      label: t("lib.unregisterMenu"),
      danger: true,
      disabled: busy,
      onSelect: () => setConfirmRemove(track),
    });
    return done();
  }

  const menuTrack = menu ? (tracks.find((t) => t.id === menu.id) ?? null) : null;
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
    if (searchPage && !search) return { title: t("lib.searchPlaceholder"), body: "" };
    if (playlistIndex) return { title: playlistSearch ? t("err.playlistNotFound") : t("lib.noPlaylists"), body: "" };
    if (noAlbumArtistMatches) return { title: t("lib.noAlbumArtists"), body: t("lib.noAlbumArtistsBody") };
    if (deviceOnly) return search
      ? { title: t("lib.notFoundHere"), body: t("lib.searchAllBody", { search }) }
      : { title: t("lib.noSongsHere"), body: "" };
    if (search) return { title: t("lib.notFound"), body: t("lib.noMatch", { search }) };
    if (!playlist && source.startsWith("pl:")) return { title: t("err.playlistNotFound"), body: t("lib.pickAnotherPlaylist") };
    if (playlist) return { title: t("lib.noSongsYet"), body: t(TOUCH ? "lib.noSongsYetTouch" : "lib.noSongsYetBody") };
    if (!baseUrl && !demo)
      return { title: t("lib.libraryEmpty"), body: t("lib.libraryEmptyDevice") };
    return { title: t("lib.libraryEmpty"), body: t("lib.libraryEmptyServer") };
  }

  if (source === "game") {
    return <Game tracks={gameTracks} scope={listeningScope} headSlot={active ? headSlot : null} loading={loading}
      page={detail.game ?? GAME_HOME} onPage={(page, up) => onView("game", { detail: { game: page }, up })} />;
  }

  if (source === "reflection") {
    return (
      <>
        <Reflection
          headSlot={active ? headSlot : null}
          tab={detail.reflectionTab ?? "history"}
          onTab={(reflectionTab) => setSource("reflection", { detail: { reflectionTab } })}
          listens={listening.listens}
          past={listening.profile.past}
          ready={listening.ready}
          failed={listening.failed}
          available={canReplay}
          addable={(memory) => !!trackForMemory(memory)}
          onPlay={(memories) => playInOrder(memories.flatMap((memory) => {
            const track = trackForMemory(memory);
            return track ? [track] : [];
          }))}
          onAdd={(memory) => {
            const track = trackForMemory(memory);
            if (track) void addToPersonalList("personal-current", [track.id]);
          }}
        />
        {notice && <div className="toast" role="status">{notice}</div>}
      </>
    );
  }

  const collectionPlayback = (
    <CollectionPlayback key={JSON.stringify([source, albumKey, artistKey, genreKey, gridKind === "artists" ? albumArtistsOnly : detail.artistAlbumOnly])}
      canPlay={playableCount > 0} canShuffle={playableCount > 1} onAction={playCollection} />
  );
  const noAlbumArtistMatches = gridKind === "artists" && albumArtistsOnly && visible.length > 0 && artists.length === 0;
  const emptyLibrary = emptyText();

  function toggleAlbumArtists() {
    const next = !albumArtistsOnly;
    anchorTileRef.current = null;
    clearSelection();
    setCardMenu(null);
    setAlbumArtistsOnly(next);
    writePref("artists.albumOnly", next);
  }
  // 「ダウンロード済みだけ表示」のフィルター。押すと入・切が替わるチップ（アイコン＋文字）にする。
  // ライブラリ全体に効く設定なので、ページごとではなく、上のバー（検索の隣）に 1 つだけ置く。
  // 入っているときは色が付く（もう一度押すと切れる。×は「チップを消す」合図なので付けない）
  const scopeControl = scopeAvailable && (
    <button
      type="button"
      className={deviceOnly ? "lib-filter-chip on" : "lib-filter-chip"}
      aria-pressed={deviceOnly}
      title={t(deviceOnly ? "lib.showAll" : "lib.showDeviceOnly")}
      onClick={() => setLibraryScope(deviceOnly ? "all" : "device")}
    >
      <DownloadedIcon />
      <span className="lib-filter-label">{t("lib.downloadedFilter")}</span>
    </button>
  );
  const searchTools = (
    <div className="lib-topbar-tools">
      {scopeControl}
      <form className="lib-search" role="search" onSubmit={(event) => {
        event.preventDefault();
        const term = searchInput.trim();
        if (!term || playlistIndex) return;
        setSettledQuery(term);
        if (source === "home") setSource("songs");
      }}>
        <button type="submit" className="lib-search-submit" aria-label={t("lib.search")} title={t("lib.search")} disabled={!searchInput.trim()}>
          <SearchIcon />
        </button>
        <input
          ref={searchRef}
          type="search"
          placeholder={t(playlistIndex ? "lib.searchPlaylists" : shortSearchHint ? "lib.search" : "lib.searchPlaceholder")}
          aria-label={t(playlistIndex ? "lib.searchPlaylists" : "lib.searchSongs")}
          value={searchInput}
          onChange={(e) => (playlistIndex ? setPlaylistQuery : setQuery)(e.target.value)}
        />
      </form>
    </div>
  );
  const showDownloadColumn = supportsDownloads && (!!baseUrl || localPaths.size > 0);
  // 曲の表で出す補助列（表の実際の幅から決める。曲名はいつも出す）
  const cols = trackColumns(tableWidth);
  // プレイリストのタイル 1 枚（プレイリストのページの、上の段と下の段で使う）
  function playlistTile(p: LibraryPlaylist) {
    const art = playlistArt(p.track_ids);
    const mark = markCover(p.id, p.track_ids);
    return (
      <div key={p.id} data-tile-key={p.id} className={selectedTiles.has(p.id) ? "lib-album selected" : "lib-album"}
        onClickCapture={(e) => toggleTile(e, p.id)} onContextMenu={(e) => (TOUCH ? e.preventDefault() : openCardMenu(e, p.track_ids, p.name))}
        onPointerDown={(e) => holdCard(e, p.track_ids, p.name)}>
        <div className="lib-album-art" draggable={!TOUCH && p.track_ids.length > 0}
          onDragStart={(e) => startTrackDrag(e, p.track_ids, p.name)}>
          <button type="button" className={mark?.stacked ? "lib-album-cover stack" : "lib-album-cover"} aria-label={t("lib.open", { name: p.name })} onClick={() => openPlaylist(p.id)}>
            {mark?.node ?? (art ? <img src={art} alt="" loading="lazy" draggable={false} /> : <PlaylistIcon />)}
          </button>
          {p.track_ids.length > 0 && cardActions(p.track_ids, p.name)}
        </div>
        <button type="button" className="lib-album-text" tabIndex={-1} title={p.name} onClick={() => openPlaylist(p.id)}>
          <MarqueeLabel text={p.name} className="lib-album-title" />
          <span className="lib-album-sub">{t("common.songCount", { count: p.track_ids.length })}</span>
        </button>
      </div>
    );
  }

  // 曲の表の見た目の設定と、列見出し（一覧のページでは、スクロールする本文の外に描くので、関数にして使い回す。
  // 中で使う値の一部はこの後ろで決まるので、描くときに呼ぶ）
  // アルバムのページでは、見出しに同じジャケットが大きく出ているので、行の小さなジャケットは出さない
  const rowArt = album === null;
  const trackTableStyle = source === "songs" ? ({ "--thumb": `${thumbSize.songs}px` } as CSSProperties) : undefined;
  const trackHead = () => (
    <thead>
      <tr>
        {cols.num && <th className="c-num">#</th>}
        {headCell("title", t("sort.title"), "c-title")}
        {cols.artist && headCell("artist", t("sort.artist"), "c-artist")}
        {album === null && cols.album && headCell("album", t("sort.album"), "c-album")}
        {cols.genre && headCell("genre", t("sort.genre"), "c-genre")}
        {cols.time && headCell("time", t("sort.time"), "c-time")}
        <th className="c-more" aria-label={t("lib.colActions")} />
        {showDownloadColumn && <th className="c-download" scope="col" aria-label={t("lib.colSaved")}>{downloadAllCell()}</th>}
      </tr>
    </thead>
  );

  function playlistDownloadControl() {
    if (!showDownloadColumn || !playlist?.track_ids.length) return null;
    // 見出しのボタンは検索結果だけでなく、プレイリスト全体を対象にする。
    const ids = playlist.track_ids;
    const count = ids.filter((id) => downloadSources.has(id)).length;
    const saved = ids.every((id) => localPaths.has(id));
    const working = offlineWork?.downloading && ids.some((id) => offlineWork.ids.has(id));
    const label = t(working ? "lib.downloading" : saved ? "lib.savedOnDevice" : "lib.download");
    const description = working || saved ? label
      : count > 0 ? t("lib.downloadUnsaved", { count })
      : t(online ? "lib.nothingToDownload" : "lib.connectToDownload");
    return (
      <button type="button" className="btn" disabled={!count || !!offlineWork} title={description}
        onClick={() => void saveOffline(ids)}>
        {working ? <span className="lib-download-spinner" aria-hidden="true" /> : saved ? <SavedOnDeviceIcon /> : <DownloadedIcon />}
        {label}
      </button>
    );
  }

  // タイルの並び（.lib-albums）に渡す、タイルの最小幅
  const tileStyle = tileKind === null ? undefined : ({
    "--tile-min": `${tileSize[tileKind]}px`,
    ...(tileCols[tileKind] ? { "--tile-columns": `repeat(${tileCols[tileKind]}, minmax(0, 1fr))` } : {}),
  } as CSSProperties);

  // 並び順（ページ名のすぐ右）。下に並ぶ中身の設定なので、中身の見出しの横に置く。
  // メニューは「何で並べるか」と「向き」の 2 段（デスクトップの定番）
  type Choice = { label: string; checked: boolean; pick: () => void };
  const sortModel: { button: string; keys: Choice[]; dirs: Choice[] } | null = (() => {
    if (groupKind) {
      const kind = groupKind;
      const cur = groupSort[kind];
      const set = (next: GroupSort) => setGroupSortFor(kind, next);
      const words = dirLabels(cur.key);
      return {
        button: `${t(GROUP_SORTS[kind].find((o) => o.key === cur.key)?.label ?? "sort.default")}・${shortDir(cur.key, cur.dir)}`,
        // 同じものを選び直したときは、向きをそのままにする
        keys: GROUP_SORTS[kind].map((o) => ({ label: t(o.label), checked: o.key === cur.key,
          pick: () => set(o.key === cur.key ? cur : { key: o.key, dir: defaultDir(o.key) }) })),
        dirs: dirOrder(cur.key).map((dir) => ({ label: words[dir], checked: cur.dir === dir, pick: () => set({ ...cur, dir }) })),
      };
    }
    if (source === "songs") {
      const words = sort ? dirLabels(sort.key) : null;
      return {
        button: songSortLabel(sort),
        keys: SONG_SORTS.map((o) => ({ label: t(o.label), checked: o.key === (sort?.key ?? null),
          pick: () => setSort(o.key === null ? null : o.key === sort?.key ? sort : { key: o.key, dir: defaultDir(o.key) }) })),
        // 「標準」（サーバーの並び）には向きが無い
        dirs: sort && words ? dirOrder(sort.key).map((dir) => ({ label: words[dir], checked: sort.dir === dir, pick: () => setSort({ ...sort, dir }) })) : [],
      };
    }
    return null;
  })();
  const sortLabel = sortModel?.button ?? "";
  const sortControl = sortModel !== null && (
    <button
      type="button"
      className="lib-sort"
      aria-haspopup="menu"
      aria-expanded={!!sortMenu}
      aria-label={t("lib.sortBy", { label: sortLabel })}
      title={t("lib.changeSort")}
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        setSortMenu((cur) => (cur ? null : { x: r.left, y: r.bottom + 4 }));
      }}
    >
      <SortIcon />
      <span className="lib-sort-label">{sortLabel}</span>
      <ChevronRightIcon className="lib-sort-chevron" />
    </button>
  );

  // タイルのホバーには「再生」だけを出す（押し間違いを防ぎ、いちばん大事な操作を目立たせる）。
  // ダウンロードは、右クリックのメニューと、開いたページの見出しで行う。全曲を保存済みなら、角に印を常に出す
  function cardActions(trackIds: string[], label: string) {
    const saved = !!baseUrl && trackIds.length > 0 && trackIds.every((id) => localPaths.has(id));
    const working = offlineWork?.downloading && trackIds.some((id) => offlineWork.ids.has(id));
    return (
      <>
        {(saved || working) && (
          <span className="lib-card-saved" role="img" aria-label={t(working ? "lib.savingShort" : "lib.savedHere")} title={t(working ? "lib.savingShort" : "lib.savedHere")}>
            {working ? <span className="lib-download-spinner" aria-hidden="true" /> : <SavedOnDeviceIcon />}
          </span>
        )}
        <div className="lib-card-actions">
          <button type="button" className="lib-album-play" aria-label={t("lib.playNamed", { name: label })} title={t("player.play")}
            onClick={() => playInOrder(tracksOf(trackIds))}><PlayIcon /></button>
        </div>
      </>
    );
  }

  // タイルの右クリックのメニュー（再生のしかたと、端末への保存）
  function openCardMenu(event: MouseEvent, trackIds: string[], label: string) {
    event.preventDefault();
    setCardMenu({ x: event.clientX, y: event.clientY, trackIds, label });
  }
  // 指の端末：タイルを長押しすると、右クリックと同じメニューを開く
  function holdCard(event: ReactPointerEvent, trackIds: string[], label: string) {
    const { clientX: x, clientY: y } = event;
    longPress.start(event, () => setCardMenu({ x, y, trackIds, label }), ".lib-card-actions");
  }
  function cardMenuEntries(trackIds: string[], label: string): MenuEntry[] {
    const list = tracksOf(trackIds);
    const count = trackIds.filter((id) => downloadSources.has(id)).length;
    const saved = !!baseUrl && trackIds.length > 0 && trackIds.every((id) => localPaths.has(id));
    const entries: MenuEntry[] = [
      { kind: "heading", label },
      { kind: "item", label: t("player.play"), onSelect: () => playCollection("play", list) },
      { kind: "item", label: t("lib.shufflePlay"), disabled: list.length < 2, onSelect: () => playCollection("shuffle", list) },
      { kind: "item", label: t("queueChoice.next"), onSelect: () => playCollection("next", list) },
      { kind: "item", label: t("lib.queueAppend"), onSelect: () => playCollection("append", list) },
    ];
    if (showDownloadColumn && (count > 0 || saved)) {
      entries.push({ kind: "divider" });
      entries.push(count > 0
        ? { kind: "item", label: t("lib.saveToDeviceN", { count }), disabled: !!offlineWork, onSelect: () => void saveOffline(trackIds) }
        : { kind: "item", label: t("lib.allSaved"), disabled: true, onSelect: () => {} });
    }
    return entries;
  }

  // 開いたアルバムなどの曲表では、「保存」列の見出しからまとめて操作できる。
  // ダウンロード済みで絞っているとき、または一覧の曲がすべて端末にあるときは、ダウンロードの削除になる
  // （曲の行と同じく、チェックの印にポインターを乗せるとゴミ箱に変わる）。削除するのは、その一覧にあるダウンロードだけ。
  const bulkDownloadable = album !== null || (source === "artists" && artistKey !== null)
    || (source === "genres" && genreKey !== null) || playlist !== null;
  function downloadAllCell() {
    if (!bulkDownloadable) return null;
    const ids = shownIds;
    const count = ids.filter((id) => downloadSources.has(id)).length;
    const working = offlineWork?.downloading && ids.some((id) => offlineWork.ids.has(id));
    if (working) return <span className="lib-track-storage" role="img" aria-label={t("lib.savingShort")} title={t("lib.savingShort")}><span className="lib-download-spinner" aria-hidden="true" /></span>;
    // この端末にだけある曲があれば、見出しからまとめてアップロードできる
    const unsent = ids.filter((id) => unsentIds.has(id));
    if (supportsDownloads && unsent.length > 0 && count === 0) {
      const label = t("lib.uploadN", { count: unsent.length });
      return (
        <button type="button" className="lib-track-download" disabled={uploading.size > 0} aria-label={label} title={label}
          onClick={() => void uploadTracks(unsent)}>
          <UploadIcon />
        </button>
      );
    }
    if (deviceOnly || count === 0) {
      // 取り込んだ音源も端末にあるので、ダウンロードの ID がある曲だけを使う。
      const downloaded = ids.filter((id) => downloadedIds.has(id));
      if (downloaded.length > 0) {
        const label = t("lib.deleteDownloadsN", { count: downloaded.length });
        return (
          <button ref={bulkOfflineButton} type="button" className="lib-track-download saved" disabled={!!offlineWork}
            aria-label={label} title={label} aria-haspopup="dialog" onClick={() => setConfirmDropOffline(downloaded)}>
            <SavedOnDeviceIcon className="lib-download-check" />
            <TrashIcon className="lib-download-trash" />
          </button>
        );
      }
    }
    if (count > 0) {
      const label = t(count === ids.length ? "lib.downloadAll" : "lib.downloadRemaining", { count });
      return (
        <button type="button" className="lib-track-download" disabled={!!offlineWork} aria-label={label} title={label}
          onClick={() => void saveOffline(ids)}>
          <DownloadedIcon />
        </button>
      );
    }
    const saved = ids.length > 0 && ids.every((id) => localPaths.has(id));
    return saved ? <span className="lib-track-storage saved" role="img" aria-label={t("lib.allSaved")} title={t("lib.allSaved")}><SavedOnDeviceIcon /></span> : null;
  }

  // 端末のライブラリに追加した曲の「保存」列。サーバーに無ければ ↑、あれば ✓（ホバーでごみ箱）
  function localStorageCell(track: Track) {
    const entry = byId.get(track.id);
    if (!baseUrl || !entry?.device) {
      return <span className="lib-track-storage" role="img" aria-label={t("lib.importedHere")} title={t("lib.importedHere")}><StorageIcon /></span>;
    }
    const sent = !!entry.server;
    const working = uploading.has(track.id);
    const action = t(sent ? "lib.removeLocal" : "lib.upload");
    return (
      <button type="button" className={`lib-track-download${sent ? " saved" : ""}`}
        aria-label={`「${track.title}」：${action}`}
        title={sent ? t("lib.removeLocalHint") : online ? action : t("lib.uploadOffline")}
        disabled={uploading.size > 0 || (!sent && !online)}
        onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") event.stopPropagation(); }}
        onDoubleClick={(event) => event.stopPropagation()}
        onDragStart={(event) => { event.preventDefault(); event.stopPropagation(); }}
        onClick={(event) => {
          event.stopPropagation();
          if (!sent) void uploadTracks([track.id]);
          else if (event.detail > 0 && window.matchMedia("(hover: none)").matches) openMenu(event, track.id);
          else askRemoveFromDevice([track.id]);
        }}>
        {working ? <span className="lib-download-spinner" aria-hidden="true" /> : sent ? (
          <><SavedOnDeviceIcon className="lib-download-check" /><TrashIcon className="lib-download-trash" /></>
        ) : <UploadIcon />}
      </button>
    );
  }

  function trackDownload(track: Track) {
    const downloaded = downloadedIds.has(track.id);
    const working = offlineWork?.ids.has(track.id);
    if (!downloaded && localPaths.has(track.id)) {
      return localStorageCell(track);
    }
    if (!downloaded && !downloadSources.has(track.id) && !working) return null;
    // 自動で保存した曲（スマートダウンロード）か。押すと消すのではなく、自分で保存した曲にする
    const auto = downloaded && (downloadedIds.get(track.id) ?? []).every((id) => offlineMeta.get(id)?.origin === "smart");
    const action = t(auto ? "lib.pinAction" : downloaded ? "lib.deleteDownload" : "lib.download");
    return (
      <button type="button" className={`lib-track-download${downloaded ? " saved" : ""}${auto ? " auto" : ""}`}
        aria-label={`「${track.title}」：${action}`}
        title={auto ? t("lib.autoSavedHint")
          : downloaded ? t("lib.deleteDownloadHint") : action}
        disabled={!!offlineWork}
        onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") event.stopPropagation(); }}
        onDoubleClick={(event) => event.stopPropagation()}
        onDragStart={(event) => { event.preventDefault(); event.stopPropagation(); }}
        onClick={(event) => {
          event.stopPropagation();
          if (!downloaded) void saveOffline([track.id]);
          else if (auto) void keepOffline(track.id);
          else if (event.detail > 0 && window.matchMedia("(hover: none)").matches) openMenu(event, track.id);
          else void dropOffline([track.id]);
        }}>
        {working ? <span className="lib-download-spinner" aria-hidden="true" /> : auto ? (
          <SavedOnDeviceIcon className="lib-download-check" />
        ) : downloaded ? (
          <><SavedOnDeviceIcon className="lib-download-check" /><TrashIcon className="lib-download-trash" /></>
        ) : <DownloadedIcon />}
      </button>
    );
  }

  return (
    <div className="lib" ref={rootRef}>
      {/* ドラッグでの範囲選択の四角 */}
      {marquee.band && (
        <div
          className="lib-marquee"
          aria-hidden="true"
          style={{
            left: marquee.band.left,
            top: marquee.band.top,
            width: Math.max(0, marquee.band.right - marquee.band.left),
            height: Math.max(0, marquee.band.bottom - marquee.band.top),
          }}
        />
      )}
      {/* 検索欄は、上部のバーの右に置く（ライブラリを見ているときだけ）。スマホは、一覧の見出しの中に置く */}
      {active && searchSlot && !searchInHead && createPortal(searchTools, searchSlot)}

      {/* 一覧の見出しと、表の列見出しの置き場所。スクロールする本文の外（上部のバーのすぐ下）に描く */}
      {active && browseTitle && headSlot && createPortal(
        <>
          <header className={gridKind && gridKind !== "home" ? "lib-browse-head over-grid" : "lib-browse-head"}>
            <div className={gridKind === "artists" ? "lib-browse-title lib-artist-browse-title" : "lib-browse-title"}>
              <h1 className="page-title">{browseTitle}</h1>
              {gridKind === "artists" ? (
                <div className="lib-artist-tools">
                  {sortControl}
                  <button type="button" className={albumArtistsOnly ? "lib-filter-chip on" : "lib-filter-chip"}
                    aria-pressed={albumArtistsOnly} onClick={toggleAlbumArtists}>
                    {t("lib.albumArtistsOnly")}
                  </button>
                </div>
              ) : !playlistIndex && sortControl}
            </div>
            {!playlistIndex && !(searchPage && !search) && collectionPlayback}
            {searchInHead && <div className="lib-head-search">{searchTools}</div>}
          </header>
          <div className="lib-col-head" ref={setColHead} />
        </>,
        headSlot,
      )}
      {demo && <div className="banner" role="status">{t("lib.demoBanner")}</div>}
      {/* 控え（キャッシュ）も無く、表示するものが何も無いときは、小さなバナーではなく、大きな案内（下の ServerUnreachable）を出す */}
      {serverError && !noServerAndNothing && (
        <div className="banner" role="status">
          <span>{t("lib.serverUnreachable")}</span>
          <button type="button" className="link" disabled={loading} onClick={reload}>{t("lib.reload")}</button>
          <button type="button" className="link" onClick={onOpenSettings}>{t("lib.connectionSettings")}</button>
        </div>
      )}
      {deviceError && (
        <div className="banner danger" role="alert">
          <WarningIcon />
          <span>{t("lib.deviceLoadFailed")}</span>
          <button type="button" className="link" disabled={loading} onClick={reload}>{t("lib.reload")}</button>
        </div>
      )}

      {/* ===== 見出し：プレイリストやアルバムを開いているとき ===== */}
      {playlist && (
        <header className={playlist.scope === "personal" ? "lib-head lib-head-with-playback personal-list-head" : "lib-head lib-head-with-playback"}>
          <button type="button" className="lib-back" aria-label={t("lib.backToPlaylists")} title={t("lib.backToPlaylists")}
            onClick={() => setSource("playlists")}>
            <BackIcon />
          </button>
          <div
            className={markCover(playlist.id, playlist.track_ids)?.stacked ? "lib-head-art pl stack" : "lib-head-art pl"}
            aria-hidden="true"
            draggable={!TOUCH && shownIds.length > 0}
            onDragStart={(e) => startTrackDrag(e, shownIds, playlist?.name ?? "")}
            title={TOUCH ? undefined : t("lib.dragToAdd")}
          >
            {markCover(playlist.id, playlist.track_ids)?.node ?? (playlistArt(playlist.track_ids) ? <img src={playlistArt(playlist.track_ids)!} alt="" draggable={false} /> : <NoteIcon />)}
          </div>
          <div className="lib-head-info">
            <div className="lib-head-kind">{t("nav.playlists")}</div>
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
                  aria-label={t("sidebar.renameField")}
                  maxLength={200}
                  value={renameText}
                  onChange={(e) => setRenameText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setRenaming(false);
                  }}
                />
                <button type="submit" className="btn primary" disabled={busy || !renameText.trim()}>
                  {t("lib.save")}
                </button>
                <button type="button" className="btn" onClick={() => setRenaming(false)}>
                  {t("lib.stop")}
                </button>
              </form>
            ) : (
              <h2 className="lib-head-title"><MarqueeLabel className="lib-head-label" text={playlist.name} /></h2>
            )}
            <div className="lib-head-sub">
              {t("common.songCount", { count: shown.length })}{shown.length > 0 && ` ・ ${formatTotal(shownSec)}`}
              {playlist.pending && t("lib.pendingSend")}
            </div>
          </div>
          {/* 名前の変更・削除などは、再生やダウンロードと分けて「…」にしまう */}
          <div className="lib-head-actions">
            {collectionPlayback}
            {playlistDownloadControl()}
            {playlist.writable && (
              <button type="button" className="btn" disabled={busy || loading} onClick={() => setEditing(playlist)}>{t("pledit.open")}</button>
            )}
            {mixable && (
              <button type="button" className="btn" onClick={playMixed}>{t("lib.playMixed")}</button>
            )}
            {playlistMenuEntries().length > 0 && (
              <button
                type="button"
                className="btn lib-head-more"
                aria-haspopup="menu"
                aria-expanded={!!playlistMenu}
                aria-label={t("lib.playlistActions")}
                title={t("lib.playlistActions")}
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  setPlaylistMenu((cur) => (cur ? null : { x: r.right - 220, y: r.bottom + 4 }));
                }}
              >
                <MoreIcon />
              </button>
            )}
          </div>
        </header>
      )}

      {album && (
        <header className="lib-head lib-head-with-playback">
          <button type="button" className="lib-back" onClick={() => setAlbumKey(null)} aria-label={t("lib.backToAlbums")} title={t("lib.backToAlbums")}>
            <BackIcon />
          </button>
          {(() => {
            // ジャケットが何種類もあるアルバムは、一覧のタイルと同じように重ねる（見出しは大きいので、乗せても散らさない）。
            // 再生中の曲がこのアルバムにあれば、その曲の絵を表にする
            const kinds = album.coverTrackIds.length;
            const playing = player.current ? trackById.get(player.current.id) : undefined;
            const playingHere = playing && playing.hasCover && album.trackIds.includes(playing.id) ? playing : undefined;
            let ids = album.coverTrackIds;
            if (playingHere) {
              const same = ids.find((id) => trackById.get(id)?.coverHash === playingHere.coverHash);
              ids = [playingHere.id, ...ids.filter((id) => id !== same)];
            }
            const picked = kinds > 1
              ? (playingHere ? [ids[0], ...pickCovers(ids.slice(1), coverSeed.seed, album.key, MAX_STACKED_COVERS - 1)] : pickCovers(ids, coverSeed.seed, album.key))
              : [];
            const stack = picked.map((id) => artOf(id, true)).filter((url): url is string => url !== null);
            const layout = stack.length > 1 ? stackLayout(stack.length, coverSeed.seed, album.key) : [];
            return (
              <div
                className={stack.length > 1 ? "lib-head-art stack" : "lib-head-art"}
                aria-hidden="true"
                draggable={!TOUCH && shownIds.length > 0}
                onDragStart={(e) => startTrackDrag(e, shownIds, album?.title ?? "")}
                title={t("lib.dragToAdd")}
              >
                {stack.length > 1 ? (
                  <>
                    {stack.map((src, depth) => ({ src, depth, card: layout[depth] })).reverse().map(({ src, depth, card }) => (
                      <span key={src} className={depth === 0 ? "lib-stack-card front" : "lib-stack-card"}
                        style={{
                          "--depth": depth,
                          "--left": `${card.left * 100}%`, "--bottom": `${card.bottom * 100}%`, "--size": `${card.size * 100}%`,
                          "--tilt": `${card.tilt}deg`,
                        } as CSSProperties}>
                        <img src={src} alt="" draggable={false} />
                      </span>
                    ))}
                    <span className="lib-stack-count">{t("lib.kindsBadge", { kinds })}</span>
                  </>
                ) : album.coverTrackId && artOf(album.coverTrackId, true) ? (
                  <img src={artOf(album.coverTrackId, true) ?? ""} alt="" />
                ) : (
                  <NoteIcon />
                )}
              </div>
            );
          })()}
          <div className="lib-head-info">
            <div className="lib-head-kind">{t("sort.album")}</div>
            <div className="lib-detail-title">
              <h2 ref={detailTitle} tabIndex={-1} className="lib-head-title">
                <MarqueeLabel className="lib-head-label" text={album.title} />
              </h2>
            </div>
            <div className="lib-head-sub">
              {formatArtists(album.artist)} ・ {t("common.songCount", { count: shown.length })} ・ {formatTotal(shownSec)}
            </div>
          </div>
          <div className="lib-head-actions">
            {collectionPlayback}
          </div>
        </header>
      )}

      {source === "artists" && artistKey !== null && (
        <header className="lib-head lib-head-with-playback">
          <button type="button" className="lib-back" onClick={() => setArtistKey(null)} aria-label={t("lib.backToArtists")} title={t("lib.backToArtists")}>
            <BackIcon />
          </button>
          <div
            className="lib-head-art round"
            aria-hidden="true"
            draggable={!TOUCH && shownIds.length > 0}
            onDragStart={(e) => startTrackDrag(e, shownIds, artistKey ?? "")}
            title={t("lib.dragToAdd")}
          >
            {(() => {
              const cover = shown.find((t) => t.hasCover);
              const art = cover ? artOf(cover.id, true) : null;
              return art ? <img src={art} alt="" /> : <span className="lib-initial">{[...(artistKey ?? "?")][0]}</span>;
            })()}
          </div>
          <div className="lib-head-info">
            <div className="lib-head-kind">{t(detail.artistAlbumOnly ? "lib.albumArtistKind" : composedFrom === 0 ? "lib.composerKind" : "sort.artist")}</div>
            <div className="lib-detail-title">
              <h2 ref={detailTitle} tabIndex={-1} className="lib-head-title">
                <MarqueeLabel className="lib-head-label" text={artistKey} />
              </h2>
            </div>
            <div className="lib-head-sub">
              {t("lib.albumsN", { count: groupAlbums(shown).length })} ・ {t("common.songCount", { count: shown.length })} ・ {formatTotal(shownSec)}
            </div>
          </div>
          <div className="lib-head-actions">
            {collectionPlayback}
          </div>
        </header>
      )}

      {source === "genres" && genreKey !== null && (
        <header className="lib-head lib-head-with-playback">
          <button type="button" className="lib-back" onClick={() => setGenreKey(null)} aria-label={t("lib.backToGenres")} title={t("lib.backToGenres")}>
            <BackIcon />
          </button>
          <div
            className={genreHue(genreKey ?? "") === null ? "lib-head-art genre none" : "lib-head-art genre"}
            style={genreHue(genreKey ?? "") === null ? undefined : ({ "--genre-hue": genreHue(genreKey ?? "") } as CSSProperties)}
            aria-hidden="true"
            draggable={!TOUCH && shownIds.length > 0}
            onDragStart={(e) => startTrackDrag(e, shownIds, genreKey || noGenre())}
            title={t("lib.dragToAdd")}
          >
            <NoteIcon />
          </div>
          <div className="lib-head-info">
            <div className="lib-head-kind">{t("sort.genre")}</div>
            <div className="lib-detail-title"><h2 className="lib-head-title">{genreKey || noGenre()}</h2></div>
            <div className="lib-head-sub">
              {t("common.songCount", { count: shown.length })} ・ {formatTotal(shownSec)}
            </div>
          </div>
          <div className="lib-head-actions">
            {collectionPlayback}
          </div>
        </header>
      )}

      {/* ===== 移動先の候補（「移動先を探す」を選んだとき） ===== */}
      {relink && (
        <section className="lib-relink" aria-label={t("lib.relinkSection")}>
          <div className="lib-relink-head">
            <div>
              <strong>{t("lib.relinkTitle", { title: relink.track.title })}</strong>
              <div className="lib-relink-note">
                {relink.result.items.length === 0
                  ? t("lib.relinkNone")
                  : t(relink.result.truncated ? "lib.relinkCandidatesTruncated" : "lib.relinkCandidates")}
              </div>
            </div>
            <button type="button" className="btn" onClick={() => setRelink(null)}>
              {t("lib.close")}
            </button>
          </div>
          {relink.result.items.length > 0 && (
            <ul className="lib-relink-list">
              {relink.result.items.map((c) => (
                <li key={c.path} className="lib-relink-item">
                  <span className="lib-relink-path">{c.path}</span>
                  <span className="lib-relink-meta">
                    {formatSize(c.size)}
                    {c.size_matches ? t("lib.sizeMatch") : ""}
                    {c.already_registered ? t("lib.alreadyRegistered") : ""}
                  </span>
                  <button type="button" className="btn" disabled={busy} onClick={() => relinkTo(c.path)}>
                    {t("lib.fixHere")}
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
              placeholder={t("lib.pathPlaceholder")}
              aria-label={t("lib.pathAria")}
              value={manualPath}
              onChange={(e) => setManualPath(e.target.value)}
            />
            <button type="submit" className="btn" disabled={busy || !manualPath.trim()}>
              {t("lib.fixToPath")}
            </button>
          </form>
        </section>
      )}

      {/* ===== ホーム ===== */}
      {gridKind === "home" && (
        <MyBoomCard
          seed={coverSeed.seed}
          tracks={currentTracks}
          artOf={artOf}
          totalText={formatTotal(currentTracks.reduce((sum, t) => sum + t.durationSec, 0))}
          mixable={mixable}
          playable={playable}
          onPlay={() => playFirst(currentTracks)}
          onShuffle={() => playCollection("shuffle", currentTracks)}
          onMix={playMixed}
          onPlayFrom={(index) => playFrom(currentTracks, index)}
          onOpen={() => setSource("pl:personal-current")}
          onBrowse={() => setSource("songs")}
        />
      )}
      {gridKind === "home" && !loading && albums.length > 0 && (
        <Home
          albums={albums}
          tracks={visible}
          recentIds={recentIds}
          artOf={artOf}
          coverSeed={coverSeed.seed}
          onOpenAlbum={openAlbumFromHome}
          onPlayAlbum={(key) => {
            const list = visible.filter((t) => `${t.albumArtist}\u0000${t.album}` === key);
            playFirst(list);
          }}
          onPlayTrack={playFrom}
        />
      )}
      {gridKind === "home" && discovery && (
        <section className="listening-home-card">
          <header>
            <h2>{discovery.title}</h2>
            <button type="button" className="btn" onClick={() => playFirst(discovery.tracks)}><PlayIcon />{t("lib.playAllMixed")}</button>
          </header>
          <p className="listening-note">{t("lib.discoveryBasis")}</p>
          <ul className="reflection-rows">
            {discovery.tracks.slice(0, 5).map((track, index) => (
              <li key={track.id}>
                <span className="reflection-track"><strong>{track.title}</strong><span>{formatArtists(track.artist)}</span></span>
                <button type="button" className="btn" aria-label={t("lib.playNamed", { name: track.title })} onClick={() => playFrom(discovery.tracks, index)}><PlayIcon /></button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* ===== 一覧：アルバムなどのまとまりの表 ===== */}
      {groupKind !== null && !groupTiles && (!playlistIndex || gridCount > 0) && (() => {
        const kind = groupKind;
        const model = groupTableModel(kind);
        const order = model.rows.map((r) => r.key);
        return (
          <div className="lib-table-frame" ref={setTableFrame}>
          <GroupTable
            {...model}
            columns={model.columns.filter((c) => groupColumnVisible(c.id, tableWidth))}
            thumbSize={thumbSize[kind]}
            headInto={colHead}
            headWidth={tableWidth}
            // プレイリストの表には、列見出しを出さない。
            //   ・並び順は「マイプレイリスト」の見出しの横の 1 か所にしたので、列見出しを押す役目が無い
            //   ・値に単位が付いている（「4 曲」「18分」）ので、列の名前が無くても読める
            //   ・一番上に置くと、すぐ下のマイブーム・マイベストだけの見出しに見え、2 つの段の区切りがぼやける
            sortable={kind !== "playlists"}
            showHead={kind !== "playlists"}
            titleSortKey="name"
            sort={groupSort[kind]}
            onSort={(key: GroupSortKey) => {
              const cur = groupSort[kind];
              // 同じ列なら向きを逆に、別の列ならその列のはじめの向きで
              setGroupSortFor(kind, cur.key === key ? { key, dir: cur.dir === "asc" ? "desc" : "asc" } : { key, dir: defaultDir(key) });
            }}
            selected={selectedTiles}
            onRowClick={(e, key) => clickGroupRow(e, key, order)}
            onToggle={(key) => {
              // 長押しで選んだ行も、まとめて操作の対象（曲）にする。タイルだけ選んで曲を選ばないと、帯の操作が黙って効かない
              const next = toggleIn(key)(selectedTiles);
              selectTiles([...next]);
            }}
            onOpen={kind === "albums" ? setAlbumKey : kind === "artists" ? setArtistKey : kind === "genres" ? setGenreKey : openPlaylist}
            onPlay={(row) => playInOrder(tracksOf(row.trackIds))}
            onMenu={(e, row) => openCardMenu(e, row.trackIds, row.title)}
            onDragRow={(e, row) => {
              // 選んだ行をつかんだら、選んだものの曲をまとめて運ぶ
              const ids = selectedTiles.has(row.key) && selectedTiles.size > 1 ? selectedIds : row.trackIds;
              startTrackDrag(e, ids, row.title);
            }}
          />
          </div>
        );
      })()}

      {playlistIndex && groupTiles && gridCount > 0 && (
        <>
          {pinnedPlaylists.length > 0 && (
            <div className="lib-albums" style={tileStyle}>{pinnedPlaylists.map(playlistTile)}</div>
          )}
          {madePlaylists.length > 0 && (
            // 作ったプレイリストの段。上の段とのあいだに線を引き、見出しを付ける
            <section className={pinnedPlaylists.length ? "lib-pl-made divided" : "lib-pl-made"} aria-label={madePlaylistsLabel()}>
              {/* 見出しと並び順。並び順が効くのはこの段だけなので、ページ名の横ではなく、ここに置く */}
              <div className="lib-pl-made-head">
                <h2 className="lib-pl-made-title">{madePlaylistsLabel()}</h2>
                {sortControl}
              </div>
              <div className="lib-albums" style={tileStyle}>{madePlaylists.map(playlistTile)}</div>
            </section>
          )}
        </>
      )}

      {/* ===== 一覧：アーティストのタイル ===== */}
      {gridKind === "artists" && groupTiles && (
        <div className="lib-albums" style={tileStyle}>
          {sortedArtists.map((a) => {
            const art = a.coverTrackId ? artOf(a.coverTrackId, true) : null;
            return (
              <div key={a.name} data-tile-key={a.name} className={selectedTiles.has(a.name) ? "lib-album selected" : "lib-album"}
                onClickCapture={(e) => toggleTile(e, a.name)} onContextMenu={(e) => (TOUCH ? e.preventDefault() : openCardMenu(e, a.trackIds, a.name))}
        onPointerDown={(e) => holdCard(e, a.trackIds, a.name)}>
                <div
                  className="lib-album-art"
                  draggable={!TOUCH}
                  onDragStart={(e) => startTrackDrag(e, a.trackIds, a.name)}
                >
                  <button
                    type="button"
                    className="lib-album-cover round"
                    aria-label={t("lib.open", { name: a.name })}
                    onClick={() => setArtistKey(a.name)}
                  >
                    {art ? <img src={art} alt="" loading="lazy" /> : <span className="lib-initial">{[...a.name][0]}</span>}
                  </button>
                  {cardActions(a.trackIds, a.name)}
                </div>
                <button type="button" className="lib-album-text center" tabIndex={-1} title={t("lib.artistTileTitle", { name: a.name, albums: a.albumCount, count: a.trackIds.length })} onClick={() => setArtistKey(a.name)}>
                  <MarqueeLabel text={a.name} className="lib-album-title" />
                  <span className="lib-album-sub">
                    {t("lib.artistTileSub", { albums: a.albumCount, count: a.trackIds.length })}
                  </span>
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* ===== 一覧：ジャンルのタイル（ジャケットを 4 枚並べる） ===== */}
      {gridKind === "genres" && groupTiles && (
        <div className="lib-albums" style={tileStyle}>
          {sortedGenres.map((g) => {
            const arts = g.coverTrackIds.map((id) => artOf(id, true)).filter((a): a is string => a !== null);
            const hue = genreHue(g.genre);
            return (
              <div key={g.genre} data-tile-key={g.genre} className={selectedTiles.has(g.genre) ? "lib-album selected" : "lib-album"}
                onClickCapture={(e) => toggleTile(e, g.genre)} onContextMenu={(e) => (TOUCH ? e.preventDefault() : openCardMenu(e, g.trackIds, g.genre || noGenre()))}
        onPointerDown={(e) => holdCard(e, g.trackIds, g.genre || noGenre())}>
                <div
                  className="lib-album-art"
                  draggable={!TOUCH}
                  onDragStart={(e) => startTrackDrag(e, visible.filter((t) => t.genre === g.genre).map((t) => t.id), g.genre || noGenre())}
                >
                  {/* ジャンルの色のカード。名前を大きく、そのジャンルのジャケットを 1 枚だけ斜めに差し込む（ジャンルごとの色は genreStyle.ts） */}
                  <button
                    type="button"
                    className={hue === null ? "lib-album-cover genre-tile none" : "lib-album-cover genre-tile"}
                    style={hue === null ? undefined : ({ "--genre-hue": hue } as CSSProperties)}
                    aria-label={t("lib.open", { name: g.genre || noGenre() })}
                    onClick={() => setGenreKey(g.genre)}
                  >
                    <span className="genre-name">{g.genre || noGenre()}</span>
                    <span className="genre-count">{t("common.songCount", { count: g.trackIds.length })}</span>
                    {arts[0] && <img className="genre-art" src={arts[0]} alt="" loading="lazy" />}
                  </button>
                  {cardActions(g.trackIds, g.genre || noGenre())}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ===== 一覧：ジャケットの並び、または曲の表 ===== */}
      {playlistIndex || gridKind === "home" || gridKind === "artists" || gridKind === "genres" || (gridKind === "albums" && !groupTiles) ? null : showGrid ? (
        <div className="lib-albums" style={tileStyle}>
          {sortedAlbums.map((a) => {
            const art = a.coverTrackId ? artOf(a.coverTrackId, true) : null;
            // ジャケットが何種類もあるアルバムは、数枚を選んで重ねる（表の 1 枚が先頭）
            const kinds = a.coverTrackIds.length;
            const stack = albumStackOf(a, coverSeed.seed, artOf);
            return (
              <div key={a.key} data-tile-key={a.key} className={selectedTiles.has(a.key) ? "lib-album selected" : "lib-album"}
                onClickCapture={(e) => toggleTile(e, a.key)} onContextMenu={(e) => (TOUCH ? e.preventDefault() : openCardMenu(e, a.trackIds, a.title))}
        onPointerDown={(e) => holdCard(e, a.trackIds, a.title)}>
                {/* ジャケット（押すとアルバムを開く）と、その上に重ねる再生ボタン */}
                <div
                  className="lib-album-art"
                  draggable={!TOUCH}
                  onDragStart={(e) => startTrackDrag(e, visible.filter((t) => `${t.albumArtist}\u0000${t.album}` === a.key).map((t) => t.id), a.title)}
                >
                  <button
                    type="button"
                    className={stack.length > 1 ? "lib-album-cover stack" : "lib-album-cover"}
                    aria-label={stack.length > 1 ? t("lib.openStack", { name: a.title, kinds }) : t("lib.open", { name: a.title })}
                    onClick={() => setAlbumKey(a.key)}
                  >
                    {stack.length > 1 ? <AlbumStack album={a} stack={stack} seed={coverSeed.seed} /> : art ? <img src={art} alt="" loading="lazy" /> : <NoteIcon />}
                  </button>
                  {cardActions(a.trackIds, a.title)}
                </div>
                {/* 名前の部分も押せるようにする（キーボードではジャケットのボタンで足りるので、移動先からは外す） */}
                <button type="button" className="lib-album-text" tabIndex={-1} title={`${a.title} — ${formatArtists(a.artist)}`} onClick={() => setAlbumKey(a.key)}>
                  <MarqueeLabel text={a.title} className="lib-album-title" />
                  <span className="lib-album-sub">
                    {formatArtists(a.artist)} ・ {t("common.songCount", { count: a.trackIds.length })}
                    {a.trackIds.some((id) => unsentIds.has(id)) && (
                      <span className="lib-unsent">{t("lib.unsentCount", { count: a.trackIds.filter((id) => unsentIds.has(id)).length })}</span>
                    )}
                  </span>
                </button>
              </div>
            );
          })}
        </div>
      ) : songTiles ? (
        shown.length > 0 && (
          // 「曲」のタイル表示。操作は表と同じ：クリックで選ぶ、ダブルクリック・Enter で再生、右クリックでメニュー、ドラッグでプレイリストへ
          <div className="lib-albums lib-song-tiles" style={tileStyle}>
            {shown.slice(0, rowLimit).map((t, i) => {
              const playing = player.current?.id === t.id;
              const isSelected = selected.has(t.id);
              const art = artOf(t.id, t.hasCover);
              return (
                <div
                  key={t.id}
                  data-tile-key={t.id}
                  data-id={t.id}
                  aria-current={playing || undefined}
                  tabIndex={0}
                  draggable={!TOUCH}
                  className={["lib-album", "lib-song-tile", playing && "playing", isSelected && "selected", !playable(t) && "missing", flashId === t.id && "flash"]
                    .filter(Boolean)
                    .join(" ")}
                  onDragStart={(e) => {
                    const ids = isSelected ? selectedIds : [t.id];
                    setDragIds(ids);
                    e.dataTransfer.effectAllowed = "copyMove";
                    e.dataTransfer.setData(TRACKS_MIME, JSON.stringify(ids));
                    if (ids.length === 1) e.dataTransfer.setData(TRACKS_LABEL_MIME, t.title);
                  }}
                  onDragEnd={endDrag}
                  onPointerDown={(e) => longPress.start(e, () => setSelected(toggleIn(t.id)))}
                  onClick={(e) => tapRow(e, t.id, i)}
                  onDoubleClick={(e) => {
                    if (!TOUCH && !e.metaKey && !e.ctrlKey && !e.shiftKey) playFrom(shown, i);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") playFrom(shown, i);
                  }}
                  onContextMenu={(e) => (TOUCH ? e.preventDefault() : openMenu(e, t.id))}
                >
                  <div className="lib-album-art">
                    <div className="lib-album-cover">{art ? <img src={art} alt="" loading="lazy" draggable={false} /> : <NoteIcon />}</div>
                    {playing && (
                      <span className="lib-song-current-mark">
                        <EqIcon playing={player.isPlaying} />
                      </span>
                    )}
                    {isSelected && <TrackSelectionMark />}
                    {(marks.like.has(t.id) || marks.star.has(t.id)) && (
                      <span className="tile-marks" aria-hidden="true">
                        {marks.like.has(t.id) && <HeartIcon filled className="mark-like-icon" />}
                        {marks.star.has(t.id) && <StarIcon filled className="mark-star-icon" />}
                      </span>
                    )}
                    <div className="lib-card-actions">
                      <button type="button" className="lib-album-play" aria-label={t.title && tr("lib.playNamed", { name: t.title })} title={tr("player.play")}
                        onClick={(e) => playButton(e, t.id, i)}>
                        {playing && player.isPlaying ? <PauseIcon /> : <PlayIcon />}
                      </button>
                    </div>
                  </div>
                  <div className="lib-album-text">
                    <MarqueeLabel text={t.title} className="lib-album-title" />
                    <MarqueeLabel text={formatArtists(t.artist)} className="lib-album-sub" />
                  </div>
                </div>
              );
            })}
            {/* まだ描いていないタイルがあるときの目印（見えてきたら続きを描く） */}
            {rowLimit < shown.length && <div ref={setMoreEl} className="lib-more" aria-hidden="true" />}
          </div>
        )
      ) : (
        shown.length > 0 && (
          // 枠（.lib-table-frame）が表の実際の幅を測る。狭いときは補助の列から順に省き、曲名の幅を先に確保する
          <div className="lib-table-frame" ref={setTableFrame}>
          {/* key：出す列が変わったら表を作り直す。Safari は、列を減らしても幅を計算し直さず、表が画面からはみ出す */}
          <table key={Object.values(cols).join()} ref={trackHeadClip} className="lib-table lib-track-table" style={trackTableStyle}>
            {browseTitle && colHead
              // 一覧のページ：列見出しは、スクロールする本文の外に、同じ幅の枠で描く（列の幅がそろう）
              ? createPortal(
                <div className="lib-table-frame lib-table-head" style={{ width: tableWidth }}>
                  <table className="lib-table lib-track-table" style={trackTableStyle}>
                    {trackHead()}
                  </table>
                </div>,
                colHead,
              )
              : trackHead()}
            <tbody>
              {shown.slice(0, rowLimit).map((t, i) => {
                const playing = player.current?.id === t.id;
                const isSelected = selected.has(t.id);
                return (
                  <Fragment key={t.id}>
                  {/* アーティストのページ：ここから先は、その人が作曲した曲 */}
                  {i === composedFrom && (
                    <tr className="lib-section-row">
                      <td colSpan={2 + [cols.num, cols.artist, album === null && cols.album, cols.genre, cols.time, showDownloadColumn].filter(Boolean).length}>{tr("lib.composedSection")}</td>
                    </tr>
                  )}
                  <tr
                    key={t.id}
                    data-id={t.id}
                    aria-current={playing || undefined}
                    tabIndex={0}
                    draggable={draggable}
                    data-reorder-id={playlist?.writable ? t.id : undefined}
                    className={[
                      playing && "playing",
                      menu?.id === t.id && "menu-open",
                      !playable(t) && "missing",
                      flashId === t.id && "flash",
                      dragIds.includes(t.id) && "dragging",
                      isSelected && "selected",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    onDragStart={(e) => {
                      // 選んだ曲をつかんだら、選んだ曲をまとめて動かす
                      const ids = isSelected ? selectedIds : [t.id];
                      setDragIds(ids);
                      e.dataTransfer.effectAllowed = "copyMove";
                      // サイドバーのプレイリストに落とすと追加できるよう、曲の ID も運ぶ
                      e.dataTransfer.setData(TRACKS_MIME, JSON.stringify(ids));
                      if (ids.length === 1) e.dataTransfer.setData(TRACKS_LABEL_MIME, t.title); // 何も無いところに落とすと、曲名のプレイリストができる
                      if (ids.length === 1) reorderTrack(e.currentTarget, t.id, e);
                    }}
                    onDragEnd={endDrag}
                    onPointerDown={(e) => longPress.start(e, () => setSelected(toggleIn(t.id)))}
                    onClick={(e) => tapRow(e, t.id, i)}
                    onDoubleClick={(e) => {
                      if (!TOUCH && !e.metaKey && !e.ctrlKey && !e.shiftKey) playFrom(shown, i);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && e.target === e.currentTarget) playFrom(shown, i);
                    }}
                    onContextMenu={(e) => (TOUCH ? e.preventDefault() : openMenu(e, t.id))}
                  >
                    {cols.num && <td className="c-num">
                      {playing ? <EqIcon playing={player.isPlaying} className="lib-eq" /> : <span className="num">{i + 1}</span>}
                    </td>}
                    <td className="c-title">
                      <div className="title-cell">
                        {/* 小さなジャケット。無い曲・端末の曲は ♪ の枠で、高さと操作をそろえる。
                            ホバーで ▶ が重なり、押すと再生（再生中の曲なら一時停止）。どの一覧でも同じ場所・同じ操作にする */}
                        {rowArt && (
                        <button type="button" className="row-art" disabled={!playable(t)}
                          aria-label={`${tr(playing && player.isPlaying ? "player.pause" : "player.play")} ${t.title}`}
                          onClick={(e) => playButton(e, t.id, i)} onDoubleClick={(e) => e.stopPropagation()}>
                          {artOf(t.id, t.hasCover) ? <img src={coverAt(artOf(t.id, t.hasCover) ?? "", 160)} alt="" loading="lazy" /> : <NoteIcon />}
                          {playing && player.isPlaying ? <PauseIcon className="art-play" /> : <PlayIcon className="art-play" />}
                        </button>
                        )}
                        <div className="title-body">
                          <div className="title-line">
                            {/* 切れている文字は、乗せたセルだけ横に流して読めるようにする（表では、いつも流すと探すのをじゃまするため） */}
                            <MarqueeLabel text={t.title} className="title-text" title={t.title} />
                            {playing && !cols.num && <EqIcon playing={player.isPlaying} className="lib-eq" />}
                            {isSelected && <TrackSelectionMark />}
                            {canMark && byId.has(t.id) && <TrackMarks trackId={t.id} className="row-marks" onNotice={setNotice} />}
                            {t.missing && !localPaths.has(t.id) && (
                              <span className="badge warn" title={tr("lib.missingBadgeTitle")}>
                                <WarningIcon />
                              </span>
                            )}
                            {unsentIds.has(t.id) && (
                              <span className="lib-unsent" title={tr("lib.unsentTitle")}>
                                {tr("lib.unsentBadge")}
                              </span>
                            )}
                          </div>
                          {/* 狭い幅では、アーティストを曲名の下にまとめて出す */}
                          <MarqueeLabel text={formatArtists(t.artist)} className="title-sub" />
                        </div>
                      </div>
                    </td>
                    {cols.artist && <td className="c-artist"><MarqueeLabel text={formatArtists(t.artist)} className="cell-marquee" title={formatArtists(t.artist)} /></td>}
                    {album === null && cols.album && <td className="c-album"><MarqueeLabel text={t.album} className="cell-marquee" title={t.album} /></td>}
                    {cols.genre && <td className="c-genre"><MarqueeLabel text={t.genre} className="cell-marquee" title={t.genre} /></td>}
                    {cols.time && <td className="c-time">{formatTime(t.durationSec)}</td>}
                    <td className="c-more">
                      <button
                        type="button"
                        className="row-more"
                        aria-label={tr("lib.trackActions", { name: t.title })}
                        title={tr("lib.colActions")}
                        onClick={(e) => openMenu(e, t.id)}
                      >
                        <MoreIcon />
                      </button>
                    </td>
                    {showDownloadColumn && <td className="c-download">{trackDownload(t)}</td>}
                  </tr>
                  </Fragment>
                );
              })}
              {/* まだ描いていない行があるときの目印（見えてきたら続きを描く） */}
              {rowLimit < shown.length && (
                <tr ref={setMoreEl} className="lib-more" aria-hidden="true">
                  {/* 列の数とちょうど同じにする（多いと見えない列ができて、余った幅をその列が取ってしまう）。曲名と「…」の 2 列はいつもある */}
                  <td colSpan={2 + [cols.num, cols.artist, album === null && cols.album, cols.genre, cols.time, showDownloadColumn].filter(Boolean).length} />
                </tr>
              )}
            </tbody>
          </table>
          </div>
        )
      )}

      {/* 一覧が空のとき */}

      {noServerAndNothing && serverError && (
        <ServerUnreachable baseUrl={baseUrl} error={serverError} busy={loading} onRetry={reload} onOpenSettings={onOpenSettings} />
      )}

      {/* 読み込みに失敗したときは「空」と誤解させないよう、出さない */}
      {!loading && (!error || (playlistIndex && !noServerAndNothing) || (deviceOnly && !deviceError)) && (showGrid ? gridCount === 0 : shown.length === 0) && (
        <div className="empty">
          <div className="empty-icon">{search ? <SearchIcon /> : <NoteIcon />}</div>
          <h2>{emptyLibrary.title}</h2>
          {emptyLibrary.body && <p>{emptyLibrary.body}</p>}
          {noAlbumArtistMatches ? <button type="button" className="btn" onClick={toggleAlbumArtists}>{t("lib.clearFilter")}</button>
            : deviceOnly && <button type="button" className="btn" onClick={() => setLibraryScope("all")}>{t("lib.showAllBtn")}</button>}
          {/* 開いていたプレイリストが無いとき（ほかの端末で消したなど）は、プレイリストの一覧へ */}
          {!playlist && source.startsWith("pl:") && (
            <button type="button" className="btn" onClick={() => setSource("playlists", { replace: true })}>{t("lib.toPlaylistList")}</button>
          )}
          {!noAlbumArtistMatches && !playlistIndex && !search && !playlist && !source.startsWith("pl:") && !deviceOnly && baseUrl && (
            <button type="button" className="btn primary" onClick={onOpenQiDrive}>
              {t("lib.openQiDrive")}
            </button>
          )}
          {!noAlbumArtistMatches && !playlistIndex && !search && !playlist && !deviceOnly && !baseUrl && !demo && (
            <button type="button" className="btn primary" onClick={onOpenDeviceSync}>{t("lib.importDeviceAudio")}</button>
          )}
        </div>
      )}
      {loading && tracks.length === 0 && <div className="lib-loading">{t("lib.loading")}</div>}

      {/* 件数と合計時間（一覧のページは、下端のステータスバーに出すので、ここには出さない） */}
      {!browseTitle && gridKind !== "home" && (showGrid ? gridCount > 0 : shown.length > 0) && (
        <div className="lib-foot">
          {gridKind === "albums"
            ? t("lib.albumsN", { count: albums.length })
            : gridKind === "artists"
              ? t("lib.artistsN", { count: artists.length })
              : gridKind === "genres"
                ? t("lib.genresN", { count: genres.length })
                : `${t("common.songCount", { count: shown.length })} ・ ${formatTotal(shownSec)}`}
          {/* 読み込み中は、全体の何曲まで読めたかを出す */}
          {loading && t("lib.loadingSuffix")}
        </div>
      )}

      {/* 選んだ曲をまとめて操作する帯（一覧の下端に、スクロールしても見えるように置く）。
          1 曲を選んだだけ（クリックしただけ）のときは出さない。1 曲の操作は行の「…」メニューでできる */}
      {/* 並びは「左：×と件数（いま何を選んでいるか）」「右：操作」。
          操作は、よく使う順に キュー・プレイリストに追加・ダウンロード の 3 つだけを見せ、
          消す系の操作（プレイリストから外す・ダウンロードを削除）は「…」にしまう（足す操作と並べると押し間違えるため）。
          「キュー」は、ページの見出しの「キュー ⌄」と同じ形にそろえる */}
      {((groupKind !== null && selectedTiles.size > (groupTiles || TOUCH ? 0 : 1)) || (selectedIds.length > (TOUCH ? 0 : 1) && !showGrid)) && (() => {
        const toDownload = selectedIds.filter((id) => downloadSources.has(id)).length;
        const downloaded = selectedIds.filter((id) => downloadedIds.get(id)?.length).length;
        const moreEntries: MenuEntry[] = [];
        if (showDownloadColumn && downloaded > 0) {
          moreEntries.push({ kind: "item", label: t("lib.deleteDownloadsMenu", { count: downloaded }), disabled: !!offlineWork,
            onSelect: () => { const ids = selectedIds; clearSelection(); void dropOffline(ids); } });
        }
        if (supportsDownloads) {
          const unsent = selectedIds.filter((id) => unsentIds.has(id));
          const onDevice = selectedIds.filter((id) => byId.get(id)?.device);
          if (unsent.length > 0) {
            moreEntries.push({ kind: "item", label: t("lib.uploadN", { count: unsent.length }), disabled: uploading.size > 0,
              onSelect: () => { clearSelection(); void uploadTracks(unsent); } });
          }
          if (onDevice.length > 0) {
            moreEntries.push({ kind: "item", label: t("lib.removeLocalN", { count: onDevice.length }), danger: true, disabled: uploading.size > 0,
              onSelect: () => { clearSelection(); askRemoveFromDevice(onDevice); } });
          }
        }
        if (playlist?.writable) {
          moreEntries.push({ kind: "item", label: t("lib.removeFromPlaylist"), danger: true, disabled: busy, onSelect: removeSelectedFromPlaylist });
        }
        // プレイリストのページで選んだときは、まとめて削除できる（最初からあるマイブーム・マイベストは消せないので、数えない）
        if (groupKind === "playlists") {
          const deletable = playlists.filter((p) => selectedTiles.has(p.id) && p.scope !== "personal");
          if (deletable.length > 0) {
            moreEntries.push({ kind: "item", label: t("lib.deletePlaylistsMenu", { count: deletable.length }), danger: true, disabled: busy,
              onSelect: () => setConfirmDeleteMany(deletable) });
          }
        }
        // ボタンの上にメニューを開く（帯は画面の下にあるため）
        const openAbove = (kind: "queue" | "more") => (e: MouseEvent<HTMLButtonElement>) => {
          const r = e.currentTarget.getBoundingClientRect();
          setSelMenu((cur) => (cur?.kind === kind ? null : { kind, x: r.left, y: r.top - 6 }));
        };
        return (
          <div className="selbar" role="toolbar" aria-label={t("lib.selectionToolbar")}>
            <div className="selbar-status">
              <button type="button" className="selbar-clear" onClick={clearSelection} aria-label={t("lib.clearSelection")} title={t("lib.clearSelectionHint")}>
                <CloseIcon />
              </button>
              <span className="selbar-count" title={t("common.songCount", { count: selectedIds.length })}>
                {groupKind !== null ? selectedTilesLabel(groupKind, selectedTiles.size) : t("select.songs", { count: selectedIds.length })}
              </span>
            </div>
            <div className="selbar-actions">
              <button type="button" className="btn" aria-haspopup="menu" aria-expanded={selMenu?.kind === "queue"} onClick={openAbove("queue")}>
                <QueueIcon />{t("lib.queueShort")}<ChevronRightIcon className="lib-queue-chevron" />
              </button>
              {/* 選んだ曲に、まとめてお気に入り・スターを付ける（付いている曲はそのまま） */}
              {canMark && (["like", "star"] as const).map((mark) => (
                <button key={mark} type="button" className={`btn mark-${mark}-btn`} data-dopa={mark} disabled={busy || !selectedIds.length}
                  onClick={() => void addToPlaylist(MARK_LISTS[mark], selectedIds).then(setNotice, (error) => setNotice(t("lib.changeFailed", { error: describeError(String(error)) })))}>
                  {mark === "like" ? <HeartIcon /> : <StarIcon />}{t(mark === "like" ? "personal.current" : "mark.starShort")}
                </button>
              ))}
              {playlists.some((p) => p.id !== playlist?.id && !isPersonalList(p.id)) && (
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
                  {t("now.addToPlaylist")}
                </button>
              )}
              {showDownloadColumn && (
                <button
                  type="button"
                  className="btn"
                  disabled={!!offlineWork || toDownload === 0}
                  title={toDownload === 0 ? t("lib.allOnDevice") : t("lib.downloadRemaining", { count: toDownload })}
                  onClick={() => { const ids = selectedIds; clearSelection(); void saveOffline(ids); }}
                >
                  <DownloadedIcon />
                  {t("lib.download")}
                </button>
              )}
              {moreEntries.length > 0 && (
                <button type="button" className="btn selbar-more" aria-haspopup="menu" aria-expanded={selMenu?.kind === "more"}
                  aria-label={t("lib.moreActions")} title={t("lib.moreActions")} onClick={openAbove("more")}>
                  <MoreIcon />
                </button>
              )}
            </div>
            {selMenu && (
              <TrackMenu
                x={selMenu.x}
                y={selMenu.y}
                above
                anchor
                onClose={() => setSelMenu(null)}
                entries={selMenu.kind === "queue" ? [
                  { kind: "item", label: t("queueChoice.next"), onSelect: () => queueSelected(true) },
                  { kind: "item", label: t("lib.queueAppend"), onSelect: () => queueSelected(false) },
                ] : moreEntries}
              />
            )}
          </div>
        );
      })()}
      {picker && (
        <TrackMenu
          x={picker.x}
          y={picker.y}
          above
          anchor
          onClose={() => setPicker(null)}
          entries={[
            { kind: "heading", label: t("lib.addSelectedTo", { count: selectedIds.length }) },
            ...playlists
              .filter((p) => p.id !== playlist?.id && !isPersonalList(p.id))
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

      {/* 一覧の下端のステータスバー：件数と、表／タイル・タイルの大きさ。スクロールする本文の外（下）に描く */}
      {active && browseTitle && footSlot && createPortal(
        <LibraryStatusBar
          count={(groupKind === "albums" ? t("lib.albumsN", { count: sortedAlbums.length })
            : groupKind === "artists" ? t("lib.artistsN", { count: sortedArtists.length })
            : groupKind === "genres" ? t("lib.genresN", { count: sortedGenres.length })
            : groupKind === "playlists" ? t("lib.playlistsN", { count: sortedPlaylists.length })
            : `${t("common.songCount", { count: shown.length })} ・ ${formatTotal(shownSec)}`) + (loading ? t("lib.loadingSuffix") : "")}
          mode={viewKind === null ? null : viewMode[viewKind]}
          onMode={(mode) => {
            if (viewKind === null) return;
            setViewMode((cur) => ({ ...cur, [viewKind]: mode }));
            writePref(viewKind === "songs" ? "songsView" : `mode.${viewKind}`, mode);
          }}
          size={zoom?.size ?? null}
          min={zoom?.min ?? TILE_MIN}
          max={zoom?.max ?? TILE_MAX}
          onSize={(size) => zoom?.set(size)}
          label={zoom?.label ?? ""}
        />,
        footSlot,
      )}

      {/* スマートダウンロード（F26）。設定でオンのときだけ働く */}
      {supportsDownloads && baseUrl && (
        <SmartDownloader
          enabled={downloadPrefs.smart}
          online={online}
          baseUrl={baseUrl}
          quality={downloadPrefs.quality}
          capBytes={downloadPrefs.smartCapGb * 1e9}
          entries={smartEntries}
          serverIdOf={(trackId) => byId.get(trackId)?.server?.id ?? null}
          lastListenAt={(serverId) => {
            const track = trackById.get(byId.get(serverId)?.track.id ?? "");
            return track ? lastHeard.get(trackKey(track)) : undefined;
          }}
          protectedTrackIds={() => playlists.filter((p) => p.scope === "personal").flatMap((p) => p.track_ids)}
          busy={() => offlineLock.current}
          onChanged={refreshOffline}
        />
      )}

      {/* 操作の結果（少しすると消える） */}
      {notice && (
        <div className="toast" role="status">
          {notice}
        </div>
      )}

      {/* 一括ダウンロードの進み具合（画面右下。^ / ⌄ で曲の一覧を開閉） */}
      {batch && (
        <DownloadPanel
          batch={batch}
          open={batchOpen}
          onToggle={() => setBatchOpen((v) => !v)}
          onCancel={() => void cancelOffline()}
          onClose={() => setBatch(null)}
        />
      )}

      {menu && menuTrack && <TrackMenu x={menu.x} y={menu.y} entries={menuEntries(menuTrack)} onClose={closeMenu} />}
      {active && editing && playlist?.id === editing.id && (
        <PlaylistEditor
          name={editing.name}
          trackIds={editing.track_ids}
          tracks={tracks}
          art={(track) => {
            const src = artOf(track.id, track.hasCover);
            return src ? coverAt(src, 160) : null;
          }}
          onSave={(ids) => {
            // 開いているあいだにほかの所で足された曲は、消さずに残す（今の中身と比べる）
            const latest = playlists.find((p) => p.id === editing.id) ?? editing;
            return saveTracks(latest, keepAddedElsewhere(editing.track_ids, latest.track_ids, ids), t("pledit.saved", { name: editing.name }));
          }}
          onClose={() => setEditing(null)}
        />
      )}

      {confirmDelete && playlist && (
        <ConfirmDialog
          title={t("sidebar.deleteConfirm", { name: playlist.name })}
          message={t("sidebar.deleteConfirmMessage")}
          confirmLabel={t("common.delete")}
          onConfirm={() => void deleteCurrent()}
          onCancel={() => setConfirmDelete(false)}
        />
      )}
      {confirmDeleteMany && (
        <ConfirmDialog
          title={confirmDeleteMany.length === 1 ? t("sidebar.deleteConfirm", { name: confirmDeleteMany[0].name }) : t("lib.confirmDeleteMany", { count: confirmDeleteMany.length })}
          message={t("sidebar.deleteConfirmMessage")}
          confirmLabel={t("common.delete")}
          onConfirm={() => void deleteMany(confirmDeleteMany)}
          onCancel={() => setConfirmDeleteMany(null)}
        />
      )}
      {confirmRemove && (
        <ConfirmDialog
          title={t("lib.confirmRemoveTitle", { title: confirmRemove.title })}
          message={t("lib.confirmRemoveMsg")}
          confirmLabel={t("lib.remove")}
          onConfirm={() => {
            const id = confirmRemove.id;
            setConfirmRemove(null);
            void removeFromLibrary(id);
          }}
          onCancel={() => setConfirmRemove(null)}
        />
      )}
      {active && confirmRemoveLocal && (
        <ConfirmDialog
          title={t("lib.confirmRemoveLocalTitle", { count: confirmRemoveLocal.length })}
          message={t("lib.confirmRemoveLocalMsg")}
          confirmLabel={t("common.delete")}
          onConfirm={() => {
            const ids = confirmRemoveLocal;
            setConfirmRemoveLocal(null);
            void removeFromDevice(ids);
          }}
          onCancel={() => setConfirmRemoveLocal(null)}
        />
      )}
      {active && confirmDropOffline && (
        <ConfirmDialog
          title={t("lib.confirmDropDlTitle", { count: confirmDropOffline.length })}
          message={t("lib.confirmDropDlMsg")}
          confirmLabel={t("common.delete")}
          onConfirm={() => {
            const ids = confirmDropOffline;
            setConfirmDropOffline(null);
            void dropOffline(ids);
          }}
          onCancel={() => {
            setConfirmDropOffline(null);
            bulkOfflineButton.current?.focus({ preventScroll: true });
          }}
        />
      )}
      {sortMenu && (
        <TrackMenu
          x={sortMenu.x}
          y={sortMenu.y}
          anchor
          onClose={() => setSortMenu(null)}
          entries={sortModel ? [
            { kind: "heading", label: t("lib.sortHeading") },
            ...sortModel.keys.map((o): MenuEntry => ({ kind: "item", label: o.label, checked: o.checked, onSelect: o.pick })),
            ...(sortModel.dirs.length ? [{ kind: "divider" } as MenuEntry] : []),
            ...sortModel.dirs.map((o): MenuEntry => ({ kind: "item", label: o.label, checked: o.checked, onSelect: o.pick })),
          ] : []}
        />
      )}
      {playlistMenu && playlist && (
        <TrackMenu
          x={playlistMenu.x}
          y={playlistMenu.y}
          anchor
          onClose={() => setPlaylistMenu(null)}
          entries={playlistMenuEntries()}
        />
      )}
      {cardMenu && (
        <TrackMenu x={cardMenu.x} y={cardMenu.y} entries={cardMenuEntries(cardMenu.trackIds, cardMenu.label)} onClose={() => setCardMenu(null)} />
      )}
      {info && (
        <TrackInfo
          track={info}
          where={demo ? "demo" : byId.get(info.id)?.server ? "server" : "device"}
          offline={localPaths.has(info.id)}
          // サーバーの曲で、つながっているときだけ、ファイルから情報を更新できる（ふだんは、ファイルの変更を自動で見つけて更新する）
          onRefresh={!demo && byId.get(info.id)?.server && online ? () => { const id = info.id; setInfo(null); void rescan(id); } : undefined}
          refreshing={busy}
          savedQuality={(() => {
            const meta = (downloadedIds.get(info.id) ?? []).map((id) => offlineMeta.get(id)).find(Boolean);
            return meta ? `${QUALITY_LABELS[meta.quality]}${meta.origin === "smart" ? t("lib.autoSavedSuffix") : ""}` : undefined;
          })()}
          onClose={() => setInfo(null)}
        />
      )}
    </div>
  );
}
