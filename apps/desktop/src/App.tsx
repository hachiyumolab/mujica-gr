import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useI18n } from "./i18n";
import "./App.css";
import { Library } from "./screens/Library";
import { Settings, type SettingsTab } from "./screens/Settings";
import { PlayerProvider } from "./player/PlayerContext";
import { IS_MAC } from "./keyboard";
import { PlayerBar } from "./player/PlayerBar";
import "./MobileLayout.css";
import {
  loadPlaybackPreferences, loadPlayerArtworkBackground,
  savePlaybackPreferences, savePlayerArtworkBackground,
  type PlaybackPreferences,
} from "./player/playbackPreferences";
import { NowPlaying } from "./player/NowPlaying";
import { Sidebar } from "./Sidebar";
import { LibraryProvider, useLibrary, type View } from "./library/LibraryContext";
import { useImportMonitor } from "./library/useImportMonitor";
import { DropAdd } from "./library/DropAdd";
import { loadBaseUrl } from "./qiDrive/settings";
import { checkHealth } from "./qiDrive/client";
import { jobTarget, statusLabel } from "./screens/jobs";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useZoom } from "./useZoom";
import { useUpdateWatch } from "./library/useUpdateWatch";
import { canGoBack, canGoForward, currentOf, goBack, goForward, historyActionOf, newHistory, pushPage, removePages, replacePage } from "./navHistory";
import { runBackGuard, sameGamePage, type GamePage } from "./game/gamePage";
import { useAndroidBack } from "./useAndroidBack";
import { BackIcon, GearIcon } from "./icons";
import { MobileTabs, type MobileTab } from "./MobileTabs";
import { MobileTabHead, TAB_SECTIONS, type TabHeadKind } from "./MobileTabHead";
import { useSwipe } from "./useSwipe";
import { useDrawerSwipe } from "./useDrawerSwipe";
import { DopagakiEffects, useDopagakiEnabled, useDopagakiExiting } from "./Dopagaki";
import { DopagakiGalaxy } from "./DopagakiGalaxy";
import { DopagakiTrail } from "./DopagakiTrail";
import { noteDopaNav } from "./dopagakiBus";
import { SwipeHint } from "./SwipeHint";
import type { ReflectionTab } from "./screens/Reflection";
import { loadThemePref, saveThemePref, type ThemePref } from "./themes";
import { albumKeyOf } from "./screens/homeData";
import { artistNames, composerNamesOf, toTrack } from "./screens/libraryData";
import { t } from "./i18n";
import { OverlayScrollbar } from "./OverlayScrollbar";

// 表示する画面：ライブラリの一覧（サイドバーで選ぶ）か、設定。
type Screen = View | "settings";

// その画面が、スマホのどのタブの中にあるか（振り返りとゲームはホームの中の切り替え。設定は、ホームの右上から開くのでホームの中）
function tabOf(screen: Screen): MobileTab {
  if (screen === "home" || screen === "reflection" || screen === "game" || screen === "settings") return "home";
  if (screen === "search") return "search";
  return "library";
}
// タブのいちばん上のページ（ホーム・ライブラリは、上の切り替えで選べるページのどれか。検索は検索のページ）
function isTabRoot(screen: Screen): boolean {
  const tab = tabOf(screen);
  return tab === "search" ? screen === "search" : TAB_SECTIONS[tab].some((s) => s.view === screen);
}

const SHELL_TITLES = { home: "nav.home", reflection: "nav.reflection" } as const;

// 見ているページ。画面に加えて、設定のタブと、開いているアルバム・アーティスト・ジャンルまでを含める
// （戻る・進むで、開いていたアルバムまで元どおりになるように）
type Place = {
  screen: Screen;
  tab: SettingsTab;
  album: string | null;
  artist: string | null;
  artistAlbumOnly?: true; // アルバム名義から開いた詳細か
  genre: string | null;
  reflectionTab?: ReflectionTab;
  game?: GamePage; // ゲームの中のページ（無ければゲームのホーム）
};
const START: Place = { screen: "home", tab: "general", album: null, artist: null, genre: null }; // 最初はホーム

// 同じページか（設定のタブは、設定を見ているときだけ区別する）
function samePlace(a: Place, b: Place): boolean {
  return (
    a.screen === b.screen &&
    (a.screen !== "settings" || a.tab === b.tab) &&
    (a.screen !== "reflection" || (a.reflectionTab ?? "history") === (b.reflectionTab ?? "history")) &&
    a.album === b.album &&
    a.artist === b.artist &&
    a.artistAlbumOnly === b.artistAlbumOnly &&
    a.genre === b.genre &&
    (a.screen !== "game" || sameGamePage(a.game, b.game))
  );
}

// ライブラリの中で一覧や詳細を移るときの指定（ライブラリ画面から渡される）
export type ViewOptions = {
  detail?: Partial<Pick<Place, "album" | "artist" | "artistAlbumOnly" | "genre" | "reflectionTab" | "game">>; // 移った先で開く詳細
  replace?: boolean; // 履歴を増やさず、今のページを置き換える（自動的な切り替え）
  up?: boolean; // 1 つ上のページへ移る。直前のページがそれなら、履歴を戻る（戻るボタンと同じ動きにして、履歴に行き来を積まない）
};

const NOTICE_MS = 5000; // 全体の通知を出しておく時間
const HEALTH_MS = 60_000; // サーバーにつながるかを確かめ直す間隔
// macOS のアプリでは、タイトルバーを透明にして（tauri.conf.json の titleBarStyle: Overlay）、信号機のボタンを土台の上に置く
const TITLEBAR_OVERLAY = IS_MAC && isTauri();
const DARK_QUERY = "(prefers-color-scheme: dark)";
const THEME_FADE_MS = 220;

// 接続先を読み、ライブラリの共通の状態（LibraryProvider）で包む
function App() {
  useI18n(); // 言語が変わったら、画面全体を描き直す
  // 設定で接続先が変わったらライブラリに反映する
  const [baseUrl, setBaseUrl] = useState(loadBaseUrl);
  return (
    <LibraryProvider baseUrl={baseUrl}>
      <Shell baseUrl={baseUrl} onBaseUrl={setBaseUrl} />
    </LibraryProvider>
  );
}

function Shell({ baseUrl, onBaseUrl }: { baseUrl: string; onBaseUrl: (value: string) => void }) {
  const { reload, synced, playlists, loading, byId } = useLibrary();
  const [collapsed, setCollapsed] = useState(false); // サイドバー：全開↔レール（その場で切替）
  const [nav, setNav] = useState(() => newHistory(START)); // 見たページの履歴（戻る・進む）
  const place = currentOf(nav);
  const screen = place.screen; // 表示中の画面
  // タブのいちばん上のページにいるか（スマホでは、戻るボタンの帯を出さず、ロゴと切り替えの見出しを出す）
  const atTabRoot = isTabRoot(screen) && !place.album && !place.artist && !place.genre;
  const tabHead: TabHeadKind | null = atTabRoot && tabOf(screen) !== "search" ? (tabOf(screen) as TabHeadKind) : null;
  const settingsTab = place.tab; // 設定の中のタブ
  const [searchSlot, setSearchSlot] = useState<HTMLElement | null>(null); // 上部のバーの検索欄の置き場所
  // 一覧の見出し（ページ名・並び順・再生操作・表の列見出し）と、下端のステータスバーの置き場所。
  // どちらもスクロールする本文（.content）の外に置く。本文の中に貼り付けて（sticky）止めると、
  // Mac の WebView（WebKit）では、スクロール領域の端と見出しの位置を別々に丸めることがあり、
  // 境目に 1 点ぶんのすき間ができて、下を通る中身が線のように透けて見えた。外に置けば、見出しの下を中身が通らない
  const [headSlot, setHeadSlot] = useState<HTMLElement | null>(null);
  const [footSlot, setFootSlot] = useState<HTMLElement | null>(null);
  const [notice, setNotice] = useState<string | null>(null); // 全体の通知（取り込みの完了など）
  // プレーヤーの曲名を押したときの合図（同じ曲を続けて押しても伝わるよう、毎回 n を変える）
  const [reveal, setReveal] = useState<{ id: string; n: number; detail?: true } | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false); // モバイルのドロワー開閉
  const [sidebarDragOpen, setSidebarDragOpen] = useState(false); // 曲を落とす間だけレールを開く
  const [nowOpen, setNowOpen] = useState(false); // 再生画面を開いているか
  const [playlistRequest, setPlaylistRequest] = useState(false);
  const openPlaylist = () => {
    setPlaylistRequest(true);
    setNowOpen(true);
  };
  const consumePlaylistRequest = useCallback(() => setPlaylistRequest(false), []);
  const closeNow = useCallback(() => setNowOpen(false), []);
  const [width, setWidth] = useState<number>(() => window.innerWidth); // ウィンドウ幅
  const [themePref, setThemePref] = useState<ThemePref>(loadThemePref); // テーマの選び方
  const [artworkBackground, setArtworkBackground] = useState(loadPlayerArtworkBackground);
  const [playbackPreferences, setPlaybackPreferences] = useState(loadPlaybackPreferences);
  const [osDark, setOsDark] = useState(() => window.matchMedia(DARK_QUERY).matches); // OS がダークか
  const { theme, appearance } = themePref;
  const themeTone = appearance === "system" ? (osDark ? "dark" : "light") : appearance;
  const themeButtonLabel = t(themeTone === "dark" ? "app.toLight" : "app.toDark");
  // サーバーにつながるか（つながらないときは、サイドバーの設定に赤い点を出す）
  const [health, setHealth] = useState<"checking" | "ok" | "ng">("checking");

  // 接続先があれば、開いたときと、そのあと一定の間隔で、つながるかを確かめる
  useEffect(() => {
    if (!baseUrl) return;
    let live = true;
    let latest = 0; // 確認が重なったときは、最後に始めた確認の結果だけを使う（古い結果で状態が戻らないように）
    const check = () => {
      const mine = ++latest;
      checkHealth(baseUrl)
        .then(() => live && mine === latest && setHealth("ok"))
        .catch(() => live && mine === latest && setHealth("ng"));
    };
    setHealth("checking");
    check();
    const timer = window.setInterval(check, HEALTH_MS);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [baseUrl]);

  const previousHealth = useRef(health);
  useEffect(() => {
    if (baseUrl && previousHealth.current !== "checking" && health !== "checking" && previousHealth.current !== health) reload();
    previousHealth.current = health;
  }, [baseUrl, health, reload]);

  // ウィンドウ幅を監視（レスポンシブ判定）
  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const isMobile = width < 640;
  const isMedium = width >= 640 && width < 1024;
  const isWide = width >= 1024;

  // 段階が変わったら既定に戻す（広い=全開／中間=レール、オーバーレイは閉じる）
  useEffect(() => {
    setDrawerOpen(false);
    setSidebarDragOpen(false);
    if (isWide) setCollapsed(false);
  }, [isMobile, isMedium, isWide]);

  const railCollapsed = (isWide && collapsed) || (isMedium && !drawerOpen);
  const railVisual = railCollapsed && !sidebarDragOpen;
  const dpgkEnabled = useDopagakiEnabled();
  const dpgkExiting = useDopagakiExiting();
  const overlayOpen = drawerOpen && (isMedium || isMobile); // 暗幕付きオーバーレイ表示中か
  const appClass = [
    "app",
    railVisual && "collapsed",
    railCollapsed && sidebarDragOpen && "rail-drag-open",
    isMedium && "medium",
    isMobile && "mobile",
    isMobile && nowOpen && "now-open",
    isMobile && atTabRoot && "at-tab-root",
    isMobile && tabHead && "tab-head-on",
    overlayOpen && "drawer-open",
  ]
    .filter(Boolean)
    .join(" ");

  // 初回は描画前に適用し、切り替え時だけフェードする
  useLayoutEffect(() => {
    const root = document.documentElement;
    const previous = root.dataset.theme;
    if (previous === theme && root.dataset.tone === themeTone) return;

    function applyTheme() {
      root.dataset.theme = theme;
      root.dataset.tone = themeTone;
    }

    if (!previous || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      applyTheme();
      return;
    }

    root.style.setProperty("--theme-fade-duration", `${THEME_FADE_MS}ms`);
    if (typeof document.startViewTransition === "function") {
      let cancelled = false;
      const transition = document.startViewTransition(() => {
        if (!cancelled) applyTheme();
      });
      return () => {
        cancelled = true;
        transition.skipTransition();
      };
    }

    // 古い WebView では、背景色と文字色を CSS で補間する
    root.classList.add("theme-fading");
    applyTheme();
    const timer = window.setTimeout(() => root.classList.remove("theme-fading"), THEME_FADE_MS);
    return () => {
      window.clearTimeout(timer);
      root.classList.remove("theme-fading");
    };
  }, [theme, themeTone]);

  // OS のライト／ダークが変わったら追いかける（「OS に合わせる」のとき）
  useEffect(() => {
    const mq = window.matchMedia(DARK_QUERY);
    const onChange = (e: MediaQueryListEvent) => setOsDark(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  // 配色と明るさを、次に開いたときのために覚えておく。
  function chooseTheme(pref: ThemePref) {
    setThemePref(pref);
    saveThemePref(pref);
  }

  // 上部のボタンでは、今の配色のまま明るさだけ切り替える。
  function handleThemeButton() {
    chooseTheme({ theme, appearance: themeTone === "dark" ? "light" : "dark" });
  }

  function chooseArtworkBackground(enabled: boolean) {
    setArtworkBackground(enabled);
    savePlayerArtworkBackground(enabled);
  }

  function choosePlaybackPreferences(next: PlaybackPreferences) {
    setPlaybackPreferences(next);
    savePlaybackPreferences(next);
  }

  const contentRef = useRef<HTMLDivElement>(null); // スクロールする本文
  const scrollPos = useRef<Partial<Record<string, number>>>({}); // 画面ごとのスクロール位置
  // スクロール位置を覚える単位：ページごと（アルバムを開いたときは、そのアルバムごと）
  const scrollKey = screen === "settings" ? `settings:${settingsTab}`
    : screen === "reflection" ? `reflection:${place.reflectionTab ?? "history"}`
    : [screen, place.album, place.artist, place.genre].join("|");
  const scrollKeyRef = useRef(scrollKey);
  scrollKeyRef.current = scrollKey;

  // 画面が変わったら、その画面で前に見ていた位置に戻す（初めての画面は一番上）
  useLayoutEffect(() => {
    if (contentRef.current) contentRef.current.scrollTop = scrollPos.current[scrollKey] ?? 0;
  }, [scrollKey]);

  // 今のページのスクロール位置を覚えておく（戻ったときに同じ位置から見られるように）
  const rememberScroll = useCallback(() => {
    if (contentRef.current) scrollPos.current[scrollKeyRef.current] = contentRef.current.scrollTop;
  }, []);

  // 画面を移る（サイドバーのほか、各画面の「設定を開く」などからも使う）。詳細（開いているアルバムなど）は閉じた状態で移る
  function go(next: Screen, tab?: SettingsTab) {
    rememberScroll();
    noteDopaNav(1);
    setNav((h) => pushPage(h, { screen: next, tab: tab ?? currentOf(h).tab, album: null, artist: null, genre: null }, samePlace));
    setDrawerOpen(false);
    setNowOpen(false); // 画面を選んだら、再生画面は閉じて、その画面を見せる
    // ふつうに画面を移るときは、前の「曲の場所を見せる」合図を消す（ライブラリに戻るたびに飛ばないように）
    setReveal(null);
  }
  // ライブラリの中から一覧や詳細を移る（アルバムを開く・プレイリストを消したときなど。合図はそのまま）
  const onView = useCallback(
    (v: View, options?: ViewOptions) => {
      rememberScroll();
      noteDopaNav(1);
      setNav((h) => {
        const next: Place = { screen: v, tab: currentOf(h).tab, album: null, artist: null, genre: null, ...options?.detail };
        if (options?.up && h.index > 0 && samePlace(h.stack[h.index - 1], next)) return goBack(h);
        return options?.replace ? replacePage(h, next) : pushPage(h, next, samePlace);
      });
    },
    [rememberScroll],
  );

  // スマホのタブ。タブごとに最後に見ていたページを覚えておき、ほかのタブから戻ったら、そのページを開く。
  // 今いるタブをもう一度押したら、そのタブのいちばん上のページへ戻る（いちばん上にいるなら、先頭までスクロールする）。
  // ホームは、もう一度押すと「おすすめ」へ戻る。ライブラリは、最後に選んでいた切り替え（プレイリストなど）へ戻る
  const lastInTab = useRef<Partial<Record<MobileTab, Place>>>({});
  const lastLibrarySection = useRef<Screen>("playlists");
  useEffect(() => {
    lastInTab.current[tabOf(place.screen)] = place;
    if (tabOf(place.screen) === "library" && isTabRoot(place.screen)) lastLibrarySection.current = place.screen;
  }, [place]);
  function chooseTab(tab: MobileTab) {
    const root: Screen = tab === "library" ? lastLibrarySection.current : tab;
    if (tab === tabOf(screen)) {
      if (atTabRoot && (tab !== "home" || screen === "home")) contentRef.current?.scrollTo({ top: 0, behavior: "smooth" });
      else go(root);
      return;
    }
    const saved = lastInTab.current[tab];
    if (!saved) {
      go(root);
      return;
    }
    rememberScroll();
    noteDopaNav(1);
    setNav((h) => pushPage(h, saved, samePlace));
    setNowOpen(false);
    setReveal(null);
  }

  function openTrackDetail(kind: "artist" | "album", id: string, artist?: string) {
    const entry = byId.get(id);
    if (!entry) return;
    const track = toTrack(entry.track);
    if (kind === "album") onView("albums", { detail: { album: albumKeyOf(track) } });
    else {
      const names = artistNames(track.artist);
      if (artist && !names.includes(artist) && !composerNamesOf(track).includes(artist)) return;
      onView("artists", { detail: { artist: artist ?? names[0] } });
    }
    setNowOpen(false);
    setDrawerOpen(false);
    setReveal((r) => ({ id: track.id, n: (r?.n ?? 0) + 1, detail: true }));
  }

  // 戻る・進む（ボタン・キー・マウスのボタンから）
  const navigate = useCallback(
    (dir: "back" | "forward") => {
      // ゲームを遊んでいる最中・結果の画面では、ゲームが先に受け取る（「やめますか？」を出す・結果を閉じる）
      if (dir === "back" && !nowOpen && runBackGuard()) return;
      rememberScroll();
      noteDopaNav(dir === "back" ? -1 : 1); // D.P.G.K.モード：移る向き
      setNav((h) => (dir === "back" ? goBack(h) : goForward(h)));
      setDrawerOpen(false);
      setNowOpen(false);
      setReveal(null);
    },
    [rememberScroll, nowOpen],
  );
  // プレイリストが消えたら（このアプリで消した・ほかの端末で消した）、そのページを戻る・進むの履歴から外す。
  // 読み込み中は一覧がそろっていないので比べない。前の一覧にあって、今の一覧に無いものだけを消えたとみなす
  const knownPlaylists = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (loading) return;
    const now = new Set(playlists.map((p) => p.id));
    const before = knownPlaylists.current;
    knownPlaylists.current = now;
    if (!before) return;
    const gone = [...before].filter((id) => !now.has(id));
    if (gone.length === 0) return;
    const views = new Set(gone.map((id) => `pl:${id}`));
    setNav((h) => removePages(h, (p) => views.has(p.screen), samePlace));
  }, [playlists, loading]);

  const backEnabled = canGoBack(nav);
  useAndroidBack(nowOpen || backEnabled, () => {
    if (nowOpen) setNowOpen(false);
    else if (!runBackGuard()) setNav((h) => goBack(h));
  });
  const forwardEnabled = canGoForward(nav);

  // 内容のパネルで 2 本指を横に払うと、戻る・進む（OS の「戻る」と同じ向き。指を右へ＝戻る）
  const mainRef = useRef<HTMLDivElement>(null);
  const mainSwipe = useSwipe(mainRef, {
    enabled: !nowOpen,
    canSwipe: (dir) => (dir === "right" ? backEnabled : forwardEnabled),
    onSwipe: (dir) => navigate(dir === "right" ? "back" : "forward"),
  });

  // スマホ：移動は下のタブで行うので、サイドバーは使わない。タブの奥のページでは、指を右へ払うと前のページに戻る
  useDrawerSwipe({ enabled: isMobile && !nowOpen && !atTabRoot && backEnabled, open: false, onOpen: () => navigate("back"), onClose: () => {} });

  // キー（Mac は ⌘[ ⌘]、Windows は Alt＋← →）とマウスの「戻る」「進む」ボタン
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const action = historyActionOf(e);
      if (!action) return;
      // 入力欄の中の Alt＋← → は、文字の移動に使う。小さな窓が開いているあいだは、裏のページを動かさない
      if (e.altKey && e.target instanceof Element && e.target.closest("input, textarea, select")) return;
      e.preventDefault();
      if (document.querySelector("[aria-modal='true']")) return;
      navigate(action);
    };
    const onMouse = (e: MouseEvent) => {
      if (e.button !== 3 && e.button !== 4) return;
      e.preventDefault();
      if (document.querySelector("[aria-modal='true']")) return;
      navigate(e.button === 3 ? "back" : "forward");
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mouseup", onMouse);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mouseup", onMouse);
    };
  }, [navigate]);

  const serverDown = !!baseUrl && health === "ng";
  const settingsLabel = t(serverDown ? "nav.settingsServerDown" : "nav.settings");
  const settingsButton = (
    <button type="button" className="page-action" aria-label={settingsLabel} title={settingsLabel} onClick={() => go("settings")}>
      <span className="nav-ic-wrap">
        <GearIcon />
        {serverDown && <span className="nav-alert" aria-hidden="true" />}
      </span>
    </button>
  );

  // 全体の通知（少しすると消える）
  const notify = useCallback((text: string) => setNotice(text), []);
  useZoom(notify); // ⌘＋ / ⌘− / ⌘0 で、アプリ全体の大きさを変える

  // F11 ではウィンドウの枠やタイトルバーも隠れる、OS の全画面表示を切り替える。
  useEffect(() => {
    if (!isTauri()) return;
    let switching = false;
    const onKey = async (event: KeyboardEvent) => {
      if (event.key !== "F11" || event.isComposing ||
          event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      event.preventDefault();
      if (event.repeat || switching) return;
      switching = true;
      try {
        const appWindow = getCurrentWindow();
        await appWindow.setFullscreen(!(await appWindow.isFullscreen()));
      } catch {
        notify(t("app.fullscreenFailed"));
      } finally {
        switching = false;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [notify, t]);

  useUpdateWatch(useCallback((version: string) => notify(t("update.notice", { version })), [notify]));
  // つながっていない間の変更を、サーバーに送った結果を知らせる
  useEffect(() => {
    if (synced) notify(synced.text);
  }, [synced, notify]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // 取り込みを見張る。終わったら知らせて、ライブラリを読み直す（取り込んだ曲がすぐ一覧に出るように）
  const importing = useImportMonitor(baseUrl, health === "ok", (job) => {
    const what = jobTarget(job.source_path);
    if (job.rescan && job.status === "completed") notify(t("qd.rescanDone", { folder: what, updated: job.imported, failed: job.failed }));
    else if (job.rescan) notify(`${jobTarget(job.source_path, true)} · ${statusLabel(job.status)}`);
    else if (job.status === "completed") notify(t("app.importDone", { what, count: job.imported }));
    else if (job.status === "cancelled") notify(t("app.importCancelled", { what }));
    else notify(t("app.importStopped", { what }));
    reload();
  });

  return (
    <PlayerProvider preferences={playbackPreferences} onPreferences={choosePlaybackPreferences}>
      <div className={appClass} data-dpgk={dpgkEnabled || dpgkExiting ? "on" : undefined}
        data-dpgk-exit={dpgkExiting ? "" : undefined} data-titlebar={TITLEBAR_OVERLAY ? "overlay" : undefined}>
        <DopagakiGalaxy nowOpen={nowOpen} />
        <DopagakiTrail />
        <DopagakiEffects page={place} nowOpen={nowOpen} />
        {/* 透明にしたタイトルバーの帯。ここをつかんで、ウィンドウを動かせる（ダブルクリックで最大化） */}
        {TITLEBAR_OVERLAY && <div className="titlebar-drag" data-tauri-drag-region />}
        {/* ===== サイドバー（音楽だけ。管理は設定の中） ===== */}
        <Sidebar
          screen={screen}
          onView={(v) => go(v)}
          onSettings={() => go("settings")}
          onImportJobs={() => go("settings", "jobs")}
          serverDown={!!baseUrl && health === "ng"}
          importing={importing.active}
          notify={notify}
          railCollapsed={railCollapsed}
          onDragReveal={setSidebarDragOpen}
          brand={
            <div className="brand">
              <button
                type="button"
                className="brand-toggle"
                aria-expanded={isMobile ? drawerOpen : !railVisual}
                aria-label={t(railVisual ? "app.sidebarExpand" : isMobile ? "app.sidebarClose" : "app.sidebarCollapse")}
                title={t(railVisual ? "app.sidebarExpand" : isMobile ? "app.sidebarClose" : "app.sidebarCollapse")}
                onClick={() => {
                  if (sidebarDragOpen) {
                    setSidebarDragOpen(false);
                    return;
                  }
                  if (isMobile || isMedium) setDrawerOpen((open) => !open);
                  else setCollapsed((closed) => !closed);
                }}
              >
                <span className="mark" aria-hidden="true"><span className="mark-symbol" /></span>
                {!railVisual && <><span className="wordmark">Muj¡c@</span><BackIcon className="brand-chevron" /></>}
              </button>
            </div>
          }
        />

        {/* ===== メイン ===== */}
        <div className="main" ref={mainRef}>
          <SwipeHint progress={mainSwipe} label={{ right: t("app.back"), left: t("app.forward") }} />
          <div className="topbar">
            <button className="hamburger" onClick={() => setDrawerOpen((v) => !v)}
              aria-expanded={drawerOpen} aria-label={t(drawerOpen ? "app.sidebarClose" : "app.menuOpen")} title={t("sidebar.menu")}>
              <svg viewBox="0 0 24 24"><path d="M4 6h16M4 12h16M4 18h16" /></svg>
            </button>
            {/* 戻る・進む（定番の場所、上のバーの左端） */}
            <div className="nav-hist">
              <button type="button" disabled={!backEnabled} onClick={() => navigate("back")} aria-label={t("app.back")} title={t("app.withKey", { label: t("app.back"), key: IS_MAC ? "⌘[" : "Alt＋←" })}>
                <BackIcon />
              </button>
              <button type="button" disabled={!forwardEnabled} onClick={() => navigate("forward")} aria-label={t("app.forward")} title={t("app.withKey", { label: t("app.forward"), key: IS_MAC ? "⌘]" : "Alt＋→" })}>
                <BackIcon className="flip" />
              </button>
            </div>
            <span className="grow" />
            {/* 検索欄の置き場所（ライブラリが自分の検索欄をここに描く） */}
            <div className="topbar-slot" ref={setSearchSlot} />
            <button
              className="tgl"
              onClick={handleThemeButton}
              aria-label={themeButtonLabel}
              title={themeButtonLabel}
            >
              {themeTone === "dark" ? (
                <svg viewBox="0 0 24 24" fill="currentColor">
                  <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
                  <circle cx="12" cy="12" r="4" />
                  <path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4" />
                </svg>
              )}
            </button>
          </div>

          {/* スマホのホーム・ライブラリのタブのいちばん上：ロゴ（またはタブの名前）と設定、その下にタブの中の切り替え */}
          {isMobile && tabHead && (
            <MobileTabHead kind={tabHead} current={screen as View} onChoose={(v) => go(v)} action={settingsButton} />
          )}
          <div className="content-head" ref={setHeadSlot} />
          <div className="content" ref={contentRef}>
            {/* ライブラリの見出しは、表示範囲と再生操作を同じ行に置くため Library 内に置く。 */}
            {/* 振り返り・設定のページ名は、タブと一緒に、スクロールする本文の外（.content-head）に描く */}
            {screen === "home" && (
              <div className="page-title-row">
                <h1 className="page-title">{t(SHELL_TITLES[screen])}</h1>
              </div>
            )}
            {/* ライブラリは一度開いたら隠すだけにして残す（画面を移るたびに全曲を読み直さず、
                選んでいた一覧・検索語もそのまま残るように）。設定は開いたときに作る */}
            <div className="screen-keep" hidden={screen === "settings"}>
              <Library
                active={screen !== "settings"}
                nowOpen={nowOpen}
                baseUrl={baseUrl}
                view={screen === "settings" ? "songs" : screen}
                detail={place}
                onView={onView}
                searchSlot={searchSlot}
                searchInHead={isMobile}
                headSlot={headSlot}
                footSlot={footSlot}
                reveal={reveal}
                onOpenSettings={() => go("settings", "general")}
                onOpenQiDrive={() => go("settings", "add")}
                onOpenDeviceSync={() => go("settings", "sync")}
              />
            </div>
            {screen === "settings" && (
              <Settings
                tab={settingsTab}
                onTab={(t) => go("settings", t)}
                themePref={themePref}
                themeTone={themeTone}
                onChooseTheme={chooseTheme}
                artworkBackground={artworkBackground}
                onChooseArtworkBackground={chooseArtworkBackground}
                playbackPreferences={playbackPreferences}
                onChoosePlaybackPreferences={choosePlaybackPreferences}
                health={baseUrl ? health : null}
                onJobStarted={importing.refresh}
                onBaseUrl={onBaseUrl}
                headSlot={headSlot}
              />
            )}
            <OverlayScrollbar />
          </div>
          <div className="content-foot" ref={setFootSlot} />

          {/* 再生画面は、内容のパネルにかぶせる（プレーヤーは、パネルの外にある） */}
          {nowOpen && <NowPlaying onClose={closeNow} notify={notify} canDragToPlaylist={!isMobile} mobile={isMobile}
            playlistRequest={playlistRequest} onPlaylistRequestHandled={consumePlaylistRequest}
            onOpenTrackDetail={openTrackDetail} />}
        </div>

        {/* 画面を切り替えても操作できるよう、プレーヤーは内容パネルの下に固定する */}
        <PlayerBar
          nowOpen={nowOpen}
          notify={notify}
          onOpenPlaylist={openPlaylist}
          artworkBackground={artworkBackground}
          onToggleNow={() => setNowOpen((v) => !v)}
          onOpenTrackDetail={openTrackDetail}
          onReveal={(id) => {
            // 設定を見ているときだけ、曲の一覧へ移る（ライブラリを見ているときは、今のページのまま曲の場所を見せる）
            if (screen === "settings") go("songs");
            else {
              setNowOpen(false);
              setDrawerOpen(false);
            }
            setReveal((r) => ({ id, n: (r?.n ?? 0) + 1 }));
          }}
        />
        {/* 再生画面を開いている間も置いたままにする（シートの動きに合わせて、薄くしたり戻したりする） */}
        {isMobile && <MobileTabs current={tabOf(screen)} onTab={chooseTab} />}
        {overlayOpen && <div className="scrim" onClick={() => setDrawerOpen(false)} />}
        {/* 全体の通知（取り込みの完了・サイドバーでの操作の結果など） */}
        <DropAdd notify={notify} />
        {notice && (
          <div className="toast app-toast" role="status">
            {notice}
          </div>
        )}
      </div>
    </PlayerProvider>
  );
}

export default App;
