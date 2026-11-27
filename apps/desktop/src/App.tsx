import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import "./App.css";
import { Library } from "./screens/Library";
import { Settings, type SettingsTab } from "./screens/Settings";
import { PlayerProvider } from "./player/PlayerContext";
import { PlayerBar } from "./player/PlayerBar";
import { NowPlaying } from "./player/NowPlaying";
import { Sidebar } from "./Sidebar";
import { LibraryProvider, useLibrary, type View } from "./library/LibraryContext";
import { useImportMonitor } from "./library/useImportMonitor";
import { loadBaseUrl } from "./qiDrive/settings";
import { checkHealth } from "./qiDrive/client";
import { jobTarget } from "./screens/jobs";
import { useZoom } from "./useZoom";

// 表示する画面：ライブラリの一覧（サイドバーで選ぶ）か、設定
type Screen = View | "settings";

// 上部のバーに出す画面の名前
function titleOf(screen: Screen): string {
  if (screen === "settings") return "設定";
  if (screen.startsWith("pl:")) return "プレイリスト";
  return { home: "ホーム", songs: "曲", albums: "アルバム", artists: "アーティスト", genres: "ジャンル" }[
    screen as "home" | "songs" | "albums" | "artists" | "genres"
  ];
}

const NOTICE_MS = 5000; // 全体の通知を出しておく時間
const HEALTH_MS = 60_000; // サーバーにつながるかを確かめ直す間隔
const THEME_KEY = "mujica.theme"; // 自分で選んだライト／ダーク（無ければ OS の設定に従う）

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

const DARK_QUERY = "(prefers-color-scheme: dark)";

// 接続先を読み、ライブラリの共通の状態（LibraryProvider）で包む
function App() {
  // 接続先は設定画面で変わるので、描画のたびに読み直す
  const baseUrl = loadBaseUrl();
  return (
    <LibraryProvider baseUrl={baseUrl}>
      <Shell baseUrl={baseUrl} />
    </LibraryProvider>
  );
}

function Shell({ baseUrl }: { baseUrl: string }) {
  const { reload } = useLibrary();
  const [collapsed, setCollapsed] = useState(false); // サイドバー：全開↔レール（その場で切替）
  const [screen, setScreen] = useState<Screen>("home"); // 表示中の画面（最初はホーム）
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("general"); // 設定の中のタブ
  const [searchSlot, setSearchSlot] = useState<HTMLElement | null>(null); // 上部のバーの検索欄の置き場所
  const [notice, setNotice] = useState<string | null>(null); // 全体の通知（取り込みの完了など）
  // プレーヤーの曲名を押したときの合図（同じ曲を続けて押しても伝わるよう、毎回 n を変える）
  const [reveal, setReveal] = useState<{ id: string; n: number } | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false); // モバイルのドロワー開閉
  const [nowOpen, setNowOpen] = useState(false); // 再生画面を開いているか
  const closeNow = useCallback(() => setNowOpen(false), []);
  const [width, setWidth] = useState<number>(() => window.innerWidth); // ウィンドウ幅
  const [themePref, setThemePref] = useState<ThemePref>(loadThemePref); // テーマの選び方
  const [osDark, setOsDark] = useState(() => window.matchMedia(DARK_QUERY).matches); // OS がダークか
  const theme: "light" | "dark" = themePref === "system" ? (osDark ? "dark" : "light") : themePref;
  // サーバーにつながるか（つながらないときは、サイドバーの設定に赤い点を出す）
  const [health, setHealth] = useState<"checking" | "ok" | "ng">("checking");

  // 接続先があれば、開いたときと、そのあと一定の間隔で、つながるかを確かめる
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
    if (isWide) setCollapsed(false);
  }, [isMobile, isMedium, isWide]);

  const railVisual = (isWide && collapsed) || (isMedium && !drawerOpen); // アイコンレール表示か
  const overlayOpen = drawerOpen && (isMedium || isMobile); // 暗幕付きオーバーレイ表示中か
  const appClass = [
    "app",
    railVisual && "collapsed",
    isMedium && "medium",
    isMobile && "mobile",
    overlayOpen && "drawer-open",
  ]
    .filter(Boolean)
    .join(" ");

  // テーマをルート要素に反映（index.css の [data-theme] が効く）
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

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

  // 上部のボタン：今見えているテーマの反対にする
  function toggleTheme() {
    chooseTheme(theme === "dark" ? "light" : "dark");
  }

  const contentRef = useRef<HTMLDivElement>(null); // スクロールする本文
  const scrollPos = useRef<Partial<Record<string, number>>>({}); // 画面ごとのスクロール位置
  const scrollKey = screen === "settings" ? `settings:${settingsTab}` : screen;

  // 画面が変わったら、その画面で前に見ていた位置に戻す（初めての画面は一番上）
  useLayoutEffect(() => {
    if (contentRef.current) contentRef.current.scrollTop = scrollPos.current[scrollKey] ?? 0;
  }, [scrollKey]);

  // 画面を移る（サイドバーのほか、各画面の「設定を開く」などからも使う）
  function go(next: Screen, tab?: SettingsTab) {
    // 今の画面のスクロール位置を覚えておく（戻ったときに同じ位置から見られるように）
    if (contentRef.current) scrollPos.current[scrollKey] = contentRef.current.scrollTop;
    setScreen(next);
    if (tab) setSettingsTab(tab);
    setDrawerOpen(false);
    setNowOpen(false); // 画面を選んだら、再生画面は閉じて、その画面を見せる
    // ふつうに画面を移るときは、前の「曲の場所を見せる」合図を消す（ライブラリに戻るたびに飛ばないように）
    setReveal(null);
  }
  // ライブラリの中から一覧を移る（プレイリストを消したときなど。スクロールの記録や合図はそのまま）
  const onView = useCallback((v: View) => setScreen(v), []);

  // 全体の通知（少しすると消える）
  const notify = useCallback((text: string) => setNotice(text), []);
  useZoom(notify); // ⌘＋ / ⌘− / ⌘0 で、アプリ全体の大きさを変える
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // 取り込みを見張る。終わったら知らせて、ライブラリを読み直す（取り込んだ曲がすぐ一覧に出るように）
  const importing = useImportMonitor(baseUrl, health === "ok", (job) => {
    const what = jobTarget(job.source_path);
    if (job.status === "completed") notify(`「${what}」の取り込みが終わりました（${job.imported} 曲）`);
    else if (job.status === "cancelled") notify(`「${what}」の取り込みを止めました`);
    else notify(`「${what}」の取り込みが途中で止まりました。設定の「取り込み状況」で確かめてください`);
    reload();
  });

  return (
    <PlayerProvider>
      <div className={appClass}>
        {/* ===== サイドバー（音楽だけ。管理は設定の中） ===== */}
        <Sidebar
          screen={screen}
          onView={(v) => go(v)}
          onSettings={() => go("settings")}
          onImportJobs={() => go("settings", "jobs")}
          hasServer={!!baseUrl}
          serverDown={!!baseUrl && health === "ng"}
          importing={importing.active}
          notify={notify}
          brand={
            <>
              <div
                className="brand"
                onClick={() => {
                  // レール時はブランドをクリックすると展開
                  if (railVisual) {
                    if (isMedium) setDrawerOpen(true);
                    else setCollapsed(false);
                  }
                }}
              >
                <span className="mark">
                  {/* アプリの印（音符）。レールでホバーすると展開アイコンに変化 */}
                  <svg className="mark-note" viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M9 17.5V6l10-2v11.5" />
                    <circle cx="6.5" cy="17.5" r="2.5" />
                    <circle cx="16.5" cy="15.5" r="2.5" />
                  </svg>
                  <span className="mark-hint" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                      <path d="M7 6l6 6-6 6M13 6l6 6-6 6" />
                    </svg>
                  </span>
                </span>
                <span className="wordmark">
                  {/* アプリ名のロゴ（.g は色付けする部分） */}
                  <span className="g">Mujic</span>@ GR
                </span>
                {!isMobile && (
                  <button
                    className="collapse"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (isMedium) setDrawerOpen((v) => !v);
                      else setCollapsed((v) => !v);
                    }}
                    aria-label="サイドバーを開閉"
                    title="サイドバーを開閉"
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                      <path d="M14 6l-6 6 6 6" />
                    </svg>
                  </button>
                )}
              </div>
            </>
          }
        />

        {/* ===== メイン ===== */}
        <div className="main">
          <div className="topbar">
            <button className="hamburger" onClick={() => setDrawerOpen((v) => !v)} aria-label="メニューを開く" title="メニュー">
              <svg viewBox="0 0 24 24"><path d="M4 6h16M4 12h16M4 18h16" /></svg>
            </button>
            <h1>{titleOf(screen)}</h1>
            <span className="grow" />
            {/* 検索欄の置き場所（ライブラリが自分の検索欄をここに描く） */}
            <div className="topbar-slot" ref={setSearchSlot} />
            <button
              className="tgl"
              onClick={toggleTheme}
              aria-label="ライト/ダークを切り替え"
              title="ライト/ダークを切り替え"
            >
              {theme === "dark" ? (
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

          <div className="content" ref={contentRef}>
            {/* ライブラリは一度開いたら隠すだけにして残す（画面を移るたびに全曲を読み直さず、
                選んでいた一覧・検索語もそのまま残るように）。設定は開いたときに作る */}
            <div className="screen-keep" hidden={screen === "settings"}>
              <Library
                active={screen !== "settings"}
                baseUrl={baseUrl}
                view={screen === "settings" ? "songs" : screen}
                onView={onView}
                searchSlot={searchSlot}
                reveal={reveal}
                onOpenSettings={() => go("settings", "general")}
                onOpenQiDrive={() => go("settings", "add")}
              />
            </div>
            {screen === "settings" && (
              <Settings
                tab={settingsTab}
                onTab={(t) => go("settings", t)}
                themePref={themePref}
                onChooseTheme={chooseTheme}
                health={baseUrl ? health : null}
                onJobStarted={importing.refresh}
              />
            )}
          </div>

          {/* 再生は画面をまたいで続くので、プレーヤーは画面の外（メインの下端）に置く */}
          {nowOpen && <NowPlaying onClose={closeNow} />}

          <PlayerBar
            nowOpen={nowOpen}
            onToggleNow={() => setNowOpen((v) => !v)}
            onReveal={(id) => {
              go(screen === "settings" ? "songs" : screen);
              setReveal((r) => ({ id, n: (r?.n ?? 0) + 1 }));
            }}
          />
        </div>
        {overlayOpen && <div className="scrim" onClick={() => setDrawerOpen(false)} />}
        {/* 全体の通知（取り込みの完了・サイドバーでの操作の結果など） */}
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
