// アプリの骨組み。左＝サイドバー（音楽だけ）、上＝戻る／進む・検索・テーマ、中央＝本文、右＝再生キュー、下＝プレーヤー。
// 配置の根拠は docs/desktop-ux.md 2 章：
//   ・ナビは左、プレーヤーは下端（参考アプリと同じ。下端は画面の縁なので、毎回同じ場所に手が行く）
//   ・プレーヤーはウィンドウの横幅いっぱい（再生は画面をまたいで続く「全体の操作」なので、ナビと本文から切り離す）
//   ・スクロールするのは本文だけ（プレーヤー・検索・戻る／進むが、曲がいくら多くても常に押せる）
//   ・キューは右（キューのボタンがプレーヤーの右側にあるので、開く場所も右にそろえる）
// 画面の行き先は履歴（戻る／進む）で持ち、画面ごとのスクロール位置を覚えておく。
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import "./App.css";
import "./screens/Library.css";
import { PlayerProvider, usePlayer } from "./player/PlayerContext";
import { PlayerBar } from "./player/PlayerBar";
import { NowPlaying } from "./player/NowPlaying";
import { QueuePanel } from "./player/QueuePanel";
import { loadBaseUrl } from "./qiDrive/settings";
import { checkHealth } from "./qiDrive/client";
import { ToastProvider } from "./ui/Toast";
import { Sidebar } from "./shell/Sidebar";
import { TopBar } from "./shell/TopBar";
import { NavContext, type Nav } from "./shell/NavContext";
import { LibraryProvider, useLibrary } from "./screens/library/LibraryContext";
import { SongsView } from "./screens/library/SongsView";
import { AlbumView, AlbumsView } from "./screens/library/AlbumsView";
import { ArtistView, ArtistsView } from "./screens/library/ArtistsView";
import { PlaylistView } from "./screens/library/PlaylistView";
import { RecentView } from "./screens/library/RecentView";
import { SearchView } from "./screens/library/SearchView";
import { Settings } from "./screens/Settings";
import { albumKeyOfTrack } from "./screens/libraryData";
import {
  canGoBack,
  canGoForward,
  createHistory,
  currentEntry,
  goBack,
  goForward,
  leaveSearch,
  parseStartView,
  pushView,
  replaceView,
  startKindOf,
  viewAfterSourceChange,
  type History,
  type SettingsSection,
  type View,
} from "./screens/nav";

const HEALTH_MS = 60_000; // サーバーにつながるかを確かめ直す間隔
const THEME_KEY = "mujica.theme"; // 自分で選んだライト／ダーク（無ければ OS の設定に従う）
const START_KEY = "mujica.startView"; // 前に開いていた入口の一覧（次に開いたときに、そこから始める）
const DARK_QUERY = "(prefers-color-scheme: dark)";

// 幅の段階（docs/desktop-ux.md 8 章）。Tauri のウィンドウは最小 800px なので、640px 未満はブラウザーで開いたときだけ
const MOBILE_MAX = 640; // これより狭いと、サイドバーは引き出し
const MEDIUM_MAX = 1024; // これより狭いと、サイドバーはアイコンだけ
const DOCK_MIN = 1200; // これ以上の広さなら、キューを本文と並べる（本文に 640px 以上が残る）

// テーマの選び方：OS に合わせる／いつもライト／いつもダーク
export type ThemePref = "system" | "light" | "dark";

// 保存したテーマの選び方を読む。無ければ（読めなければ）OS に合わせる
function loadThemePref(): ThemePref {
  try {
    const saved = window.localStorage.getItem(THEME_KEY);
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // 読めない環境では OS の設定に従う
  }
  return "system";
}

function loadStartView(): View {
  try {
    return parseStartView(window.localStorage.getItem(START_KEY), true);
  } catch {
    return { kind: "songs" };
  }
}

function App() {
  // 接続先は設定で変わる。変わったらライブラリを読み直すので、ここで持つ
  const [baseUrl, setBaseUrl] = useState(loadBaseUrl);
  return (
    <ToastProvider>
      <PlayerProvider>
        <LibraryProvider baseUrl={baseUrl}>
          <Shell baseUrl={baseUrl} onBaseUrlChange={setBaseUrl} />
        </LibraryProvider>
      </PlayerProvider>
    </ToastProvider>
  );
}

type ShellProps = {
  baseUrl: string;
  onBaseUrlChange: (url: string) => void;
};

function Shell({ baseUrl, onBaseUrlChange }: ShellProps) {
  const lib = useLibrary();
  const player = usePlayer();
  const [history, setHistory] = useState<History>(() => createHistory(loadStartView()));
  const historyRef = useRef(history);
  historyRef.current = history;
  const entry = currentEntry(history);
  const view = entry.view;
  const [reveal, setReveal] = useState<{ id: string; n: number } | null>(null);
  const [lastSettings, setLastSettings] = useState<SettingsSection>("connection");

  const [collapsed, setCollapsed] = useState(false); // 広い幅で、サイドバーを縮めているか
  const [drawerOpen, setDrawerOpen] = useState(false); // 狭い幅で、サイドバーを重ねて開いているか
  const [nowOpen, setNowOpen] = useState(false); // 再生画面を開いているか
  const [queueOpen, setQueueOpen] = useState(false); // 再生キューを開いているか
  const [width, setWidth] = useState<number>(() => window.innerWidth);
  const [themePref, setThemePref] = useState<ThemePref>(loadThemePref);
  const [osDark, setOsDark] = useState(() => window.matchMedia(DARK_QUERY).matches);
  const theme: "light" | "dark" = themePref === "system" ? (osDark ? "dark" : "light") : themePref;
  const [health, setHealth] = useState<"checking" | "ok" | "ng">("checking"); // サーバーにつながるか（左下の丸の色）

  const contentRef = useRef<HTMLDivElement>(null); // スクロールする本文
  const scrollPos = useRef(new Map<number, number>()); // 画面（履歴の 1 件）ごとのスクロール位置
  const searchRef = useRef<HTMLInputElement>(null);

  // ===== 画面の移動 =====

  // 履歴を変える。変える前に、今の画面のスクロール位置を覚えておく（戻ったときに同じ位置から見せる）
  const updateHistory = useCallback((change: (h: History) => History) => {
    const before = historyRef.current;
    const next = change(before);
    if (next === before) return;
    if (contentRef.current) scrollPos.current.set(currentEntry(before).id, contentRef.current.scrollTop);
    setHistory(next);
  }, []);

  const navigate = useCallback(
    (next: View) => {
      updateHistory((h) => pushView(h, next));
      setReveal(null); // ふつうに移るときは、前の「曲の場所を見せる」合図を消す
      setDrawerOpen(false);
      setNowOpen(false); // 画面を選んだら、再生画面は閉じて、その画面を見せる
    },
    [updateHistory],
  );

  const openAlbum = useCallback(
    (key: string, revealId?: string) => {
      navigate({ kind: "album", key });
      if (revealId) setReveal((r) => ({ id: revealId, n: (r?.n ?? 0) + 1 }));
    },
    [navigate],
  );
  const openArtist = useCallback((name: string) => navigate({ kind: "artist", name }), [navigate]);
  const openSettings = useCallback((section: SettingsSection) => navigate({ kind: "settings", section }), [navigate]);
  const back = useCallback(() => {
    updateHistory(goBack);
    setReveal(null);
    setNowOpen(false);
  }, [updateHistory]);
  const forward = useCallback(() => {
    updateHistory(goForward);
    setReveal(null);
    setNowOpen(false);
  }, [updateHistory]);

  // 検索：打ち始めたら検索の画面へ（履歴に積む）。打ち直しは置き換え（1 文字ごとに履歴を増やさない）。消したら前の画面へ
  const onQuery = useCallback(
    (q: string) => {
      setNowOpen(false);
      if (!q.trim()) {
        updateHistory(leaveSearch);
        return;
      }
      updateHistory((h) => (currentEntry(h).view.kind === "search" ? replaceView(h, { kind: "search", q }) : pushView(h, { kind: "search", q })));
    },
    [updateHistory],
  );
  const clearQuery = useCallback(() => updateHistory(leaveSearch), [updateHistory]);

  // 画面が変わったら、その画面で前に見ていた位置に戻す（初めての画面は一番上）
  useLayoutEffect(() => {
    if (contentRef.current) contentRef.current.scrollTop = scrollPos.current.get(entry.id) ?? 0;
  }, [entry.id]);

  // 入口の一覧を開いたら、次に開いたときのために覚えておく。設定の項目も覚えておく（左下の設定から、同じ項目に戻れるように）
  useEffect(() => {
    const kind = startKindOf(view);
    if (kind) {
      try {
        window.localStorage.setItem(START_KEY, kind);
      } catch {
        // 保存できない環境では覚えない
      }
    }
    if (view.kind === "settings") setLastSettings(view.section);
  }, [view]);

  // 参照先（サーバー／この端末）を切り替えたら、履歴を作り直す（もう一方のライブラリの画面には戻れないため）
  const firstMode = useRef(true);
  useEffect(() => {
    if (firstMode.current) {
      firstMode.current = false;
      return;
    }
    scrollPos.current.clear();
    setReveal(null);
    setHistory((h) => createHistory(viewAfterSourceChange(currentEntry(h).view, lib.hasRecent)));
    // 参照先が変わったときだけ動かす
  }, [lib.mode]);

  // プレーヤーの曲名・アルバム名：その曲のアルバムを開いて、行を光らせる。アルバムが見つからなければ曲の一覧で探す
  const revealCurrent = useCallback(() => {
    const current = player.current;
    if (!current) return;
    const key = albumKeyOfTrack(lib.byId.get(current.id) ?? current);
    if (lib.albumByKey.has(key)) {
      openAlbum(key, current.id);
    } else {
      navigate({ kind: "songs" });
      setReveal((r) => ({ id: current.id, n: (r?.n ?? 0) + 1 }));
    }
  }, [player.current, lib.byId, lib.albumByKey, openAlbum, navigate]);

  // ===== サーバーにつながるか（接続先があれば、開いたときと、そのあと一定の間隔で確かめる） =====
  useEffect(() => {
    if (!baseUrl) return;
    let live = true;
    const check = () => {
      checkHealth(baseUrl)
        .then(() => live && setHealth("ok"))
        .catch(() => live && setHealth("ng"));
    };
    setHealth("checking");
    check();
    const timer = window.setInterval(check, HEALTH_MS);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [baseUrl]);

  // ===== 幅とテーマ =====
  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const isMobile = width < MOBILE_MAX;
  const isMedium = width >= MOBILE_MAX && width < MEDIUM_MAX;
  const isWide = width >= MEDIUM_MAX;
  const dockQueue = width >= DOCK_MIN;

  // 段階が変わったら、重ねて開いていたサイドバーは閉じる
  useEffect(() => {
    setDrawerOpen(false);
    if (isWide) setCollapsed(false);
  }, [isMobile, isMedium, isWide]);

  const rail = (isWide && collapsed) || (isMedium && !drawerOpen); // アイコンだけの表示か
  const overlayOpen = drawerOpen && (isMedium || isMobile); // 暗幕付きで重ねて開いているか
  const appClass = [
    "app",
    rail && "collapsed",
    isMedium && "medium",
    isMobile && "mobile",
    overlayOpen && "drawer-open",
    queueOpen && dockQueue && "queue-docked",
  ]
    .filter(Boolean)
    .join(" ");

  // テーマをルート要素に反映（index.css の [data-theme] が効く）
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  // キューを並べているあいだは、通知をキューの左に出す（キューに重ならないように）
  useEffect(() => {
    document.documentElement.dataset.queue = queueOpen && dockQueue ? "docked" : "none";
  }, [queueOpen, dockQueue]);

  // OS のライト／ダークが変わったら追いかける（「OS に合わせる」のとき）
  useEffect(() => {
    const mq = window.matchMedia(DARK_QUERY);
    const onChange = (e: MediaQueryListEvent) => setOsDark(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  // テーマの選び方を変え、次に開いたときのために覚えておく（「OS に合わせる」は記録を消す）
  function chooseTheme(pref: ThemePref) {
    setThemePref(pref);
    try {
      if (pref === "system") window.localStorage.removeItem(THEME_KEY);
      else window.localStorage.setItem(THEME_KEY, pref);
    } catch {
      // 保存できない環境では、この回だけの切り替えにする
    }
  }

  // ===== キーボードとマウスの戻る・進むボタン =====
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target instanceof HTMLElement ? e.target : null;
      const typing = el?.closest("input, textarea, select") || el?.isContentEditable;
      if (document.querySelector("[aria-modal='true']")) return; // 小さな窓が開いているあいだは受け取らない
      const mod = e.metaKey || e.ctrlKey;
      // 検索欄へ：「/」（文字を入力中でないとき）か ⌘F（Windows は Ctrl+F）
      if ((e.key === "/" && !typing && !mod) || (mod && (e.key === "f" || e.key === "F"))) {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
        return;
      }
      if (typing) return;
      // 戻る／進む：Alt+← →（Windows の決まり）と ⌘[ ⌘]（macOS の決まり）
      if ((e.altKey && e.key === "ArrowLeft") || (mod && e.key === "[")) {
        e.preventDefault();
        back();
      } else if ((e.altKey && e.key === "ArrowRight") || (mod && e.key === "]")) {
        e.preventDefault();
        forward();
      }
    };
    // マウスの戻る（3）・進む（4）ボタン
    const onMouse = (e: MouseEvent) => {
      if (e.button === 3) {
        e.preventDefault();
        back();
      } else if (e.button === 4) {
        e.preventDefault();
        forward();
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mouseup", onMouse);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mouseup", onMouse);
    };
  }, [back, forward]);

  const nav: Nav = useMemo(
    () => ({ view, entryId: entry.id, navigate, openAlbum, openArtist, openSettings, reveal }),
    [view, entry.id, navigate, openAlbum, openArtist, openSettings, reveal],
  );

  return (
    <NavContext.Provider value={nav}>
      <div className={appClass}>
        <Sidebar
          root={entry.root}
          rail={rail}
          health={health}
          showCollapse={isWide}
          lastSettings={lastSettings}
          onNavigate={navigate}
          onExpand={() => {
            if (isMedium) setDrawerOpen(true);
            else setCollapsed(false);
          }}
          onToggleCollapse={() => setCollapsed((v) => !v)}
        />

        <div className="main">
          <TopBar
            ref={searchRef}
            showMenu={isMobile}
            onMenu={() => setDrawerOpen((v) => !v)}
            canBack={canGoBack(history)}
            canForward={canGoForward(history)}
            onBack={back}
            onForward={forward}
            query={view.kind === "search" ? view.q : ""}
            onQuery={onQuery}
            onClearQuery={clearQuery}
            theme={theme}
            onToggleTheme={() => chooseTheme(theme === "dark" ? "light" : "dark")}
          />
          <main className="content" ref={contentRef}>
            {/* 画面ごとに作り直す（履歴の 1 件ごとに、表の行数や選択を持つ）。検索語の打ち直しでは作り直さない */}
            <ViewSwitch
              key={entry.id}
              view={view}
              baseUrl={baseUrl}
              onBaseUrlChange={onBaseUrlChange}
              themePref={themePref}
              onChooseTheme={chooseTheme}
              onSection={openSettings}
            />
          </main>
          {/* 再生画面は本文の上にかぶせる（プレーヤーは隠さない） */}
          {nowOpen && (
            <NowPlaying
              onClose={() => setNowOpen(false)}
              onArtist={openArtist}
              onAlbum={revealCurrent}
            />
          )}
        </div>

        {queueOpen && <QueuePanel docked={dockQueue} onClose={() => setQueueOpen(false)} />}

        <PlayerBar
          onTitle={revealCurrent}
          onArtist={openArtist}
          onAlbum={revealCurrent}
          nowOpen={nowOpen}
          onToggleNow={() => setNowOpen((v) => !v)}
          queueOpen={queueOpen}
          onToggleQueue={() => setQueueOpen((v) => !v)}
        />
        {overlayOpen && <div className="scrim" onClick={() => setDrawerOpen(false)} />}
      </div>
    </NavContext.Provider>
  );
}

type ViewSwitchProps = {
  view: View;
  baseUrl: string;
  onBaseUrlChange: (url: string) => void;
  themePref: ThemePref;
  onChooseTheme: (pref: ThemePref) => void;
  onSection: (section: SettingsSection) => void;
};

// 本文に出す画面を選ぶ
function ViewSwitch({ view, baseUrl, onBaseUrlChange, themePref, onChooseTheme, onSection }: ViewSwitchProps) {
  switch (view.kind) {
    case "recent":
      return <RecentView />;
    case "artists":
      return <ArtistsView />;
    case "artist":
      return <ArtistView name={view.name} />;
    case "albums":
      return <AlbumsView />;
    case "album":
      return <AlbumView albumKey={view.key} />;
    case "songs":
      return <SongsView />;
    case "playlist":
      return <PlaylistView id={view.id} />;
    case "search":
      return <SearchView query={view.q} />;
    case "settings":
      return (
        <Settings
          section={view.section}
          onSection={onSection}
          baseUrl={baseUrl}
          onBaseUrlChange={onBaseUrlChange}
          themePref={themePref}
          onChooseTheme={onChooseTheme}
        />
      );
  }
}

export default App;
