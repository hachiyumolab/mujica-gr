import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import "./App.css";
import { Library } from "./screens/Library";
import { ImportJobs } from "./screens/ImportJobs";
import { Settings } from "./screens/Settings";
import { QiDriveBrowser } from "./screens/QiDriveBrowser";
import { PlayerProvider } from "./player/PlayerContext";
import { PlayerBar } from "./player/PlayerBar";
import { NowPlaying } from "./player/NowPlaying";
import { loadBaseUrl } from "./qiDrive/settings";
import { checkHealth } from "./qiDrive/client";

// サイドバーのナビ項目。画面を増やすときは、ここにキーを足していく。
type NavKey = "library" | "qi" | "jobs" | "settings";

const NAV: { key: NavKey; label: string; icon: ReactNode }[] = [
  {
    key: "library",
    label: "ライブラリ",
    icon: (
      <svg className="ic" viewBox="0 0 24 24">
        <path d="M9 18V5l12-2v13" />
        <circle cx="6" cy="18" r="3" />
        <circle cx="18" cy="16" r="3" />
      </svg>
    ),
  },
  {
    key: "qi",
    label: "Qi Drive",
    icon: (
      <svg className="ic" viewBox="0 0 24 24">
        <path d="M3 7h6l2 2h10v10H3z" />
      </svg>
    ),
  },
  {
    key: "jobs",
    label: "取り込み状況",
    icon: (
      <svg className="ic" viewBox="0 0 24 24">
        <path d="M12 3v12" />
        <path d="M7 10l5 5 5-5" />
        <path d="M5 21h14" />
      </svg>
    ),
  },
  {
    key: "settings",
    label: "設定",
    icon: (
      <svg className="ic" viewBox="0 0 24 24">
        <path d="M4 6h16M4 12h16M4 18h16" />
        <path d="M8 4v4m8 2v4m-6 2v4" />
      </svg>
    ),
  },
];

const TITLES: Record<NavKey, string> = {
  library: "ライブラリ",
  qi: "Qi Drive",
  jobs: "取り込み状況",
  settings: "設定",
};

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

// 接続先の URL から、表示用にホスト名（とポート）だけを取り出す。読めなければそのまま返す。
function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function App() {
  const [collapsed, setCollapsed] = useState(false); // サイドバー：全開↔レール（その場で切替）
  const [active, setActive] = useState<NavKey>("library"); // 表示中の画面
  // プレーヤーの曲名を押したときの合図（同じ曲を続けて押しても伝わるよう、毎回 n を変える）
  const [reveal, setReveal] = useState<{ id: string; n: number } | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false); // モバイルのドロワー開閉
  const [nowOpen, setNowOpen] = useState(false); // 再生画面を開いているか
  const closeNow = useCallback(() => setNowOpen(false), []);
  const [width, setWidth] = useState<number>(() => window.innerWidth); // ウィンドウ幅
  const [themePref, setThemePref] = useState<ThemePref>(loadThemePref); // テーマの選び方
  const [osDark, setOsDark] = useState(() => window.matchMedia(DARK_QUERY).matches); // OS がダークか
  const theme: "light" | "dark" = themePref === "system" ? (osDark ? "dark" : "light") : themePref;
  // 接続先は設定画面で変わるので、画面を移るたびに読み直す（描画のたびに読むだけで足りる）
  const baseUrl = loadBaseUrl();
  // サーバーにつながるか（サイドバーの下端の丸の色に使う）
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
  const scrollPos = useRef<Partial<Record<NavKey, number>>>({}); // 画面ごとのスクロール位置

  // 画面が変わったら、その画面で前に見ていた位置に戻す（初めての画面は一番上）
  useLayoutEffect(() => {
    if (contentRef.current) contentRef.current.scrollTop = scrollPos.current[active] ?? 0;
  }, [active]);

  // 画面を移る（サイドバーのほか、各画面の「設定を開く」などからも使う）
  function go(key: NavKey) {
    // 今の画面のスクロール位置を覚えておく（戻ったときに同じ位置から見られるように）
    if (contentRef.current) scrollPos.current[active] = contentRef.current.scrollTop;
    setActive(key);
    setDrawerOpen(false);
    setNowOpen(false); // 画面を選んだら、再生画面は閉じて、その画面を見せる
    // ふつうに画面を移るときは、前の「曲の場所を見せる」合図を消す（ライブラリに戻るたびに飛ばないように）
    setReveal(null);
  }

  return (
    <PlayerProvider>
      <div className={appClass}>
        {/* ===== サイドバー ===== */}
        <aside className="side">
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

          <nav className="navscroll">
            {NAV.map((n) => (
              <button
                type="button"
                key={n.key}
                className={active === n.key ? "nav active" : "nav"}
                data-label={n.label}
                aria-current={active === n.key ? "page" : undefined}
                onClick={() => go(n.key)}
              >
                {n.icon}
                <span className="lbl">{n.label}</span>
              </button>
            ))}
          </nav>

          {/* 今の接続先（押すと設定へ）。接続先が無いときはデモで動いていることを知らせる */}
          <button
            type="button"
            className="conn"
            data-label={
              !baseUrl ? "デモ（接続先なし）" : health === "ng" ? `つながりません：${hostOf(baseUrl)}` : `接続先：${hostOf(baseUrl)}`
            }
            onClick={() => go("settings")}
            title="接続先の設定を開く"
          >
            <span className={!baseUrl ? "conn-dot" : `conn-dot ${health}`} aria-hidden="true" />
            <span className="lbl conn-text">
              <span className="conn-head">{!baseUrl ? "デモで表示中" : health === "ng" ? "つながりません" : "接続先"}</span>
              <span className="conn-sub">{baseUrl ? hostOf(baseUrl) : "接続先を設定する"}</span>
            </span>
          </button>
        </aside>

        {/* ===== メイン ===== */}
        <div className="main">
          <div className="topbar">
            <button className="hamburger" onClick={() => setDrawerOpen((v) => !v)} aria-label="メニューを開く" title="メニュー">
              <svg viewBox="0 0 24 24"><path d="M4 6h16M4 12h16M4 18h16" /></svg>
            </button>
            <h1>{TITLES[active]}</h1>
            <span className="grow" />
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
                選んでいたタブ・検索語もそのまま残るように）。ほかの画面は開いたときに作る */}
            <div className="screen-keep" hidden={active !== "library"}>
              <Library
                active={active === "library"}
                baseUrl={baseUrl}
                reveal={reveal}
                onOpenSettings={() => go("settings")}
                onOpenQiDrive={() => go("qi")}
              />
            </div>
            {active === "qi" && <QiDriveBrowser onOpenSettings={() => go("settings")} onOpenJobs={() => go("jobs")} />}
            {active === "jobs" && <ImportJobs onOpenSettings={() => go("settings")} onOpenQiDrive={() => go("qi")} />}
            {active === "settings" && <Settings themePref={themePref} onChooseTheme={chooseTheme} />}
          </div>

          {/* 再生は画面をまたいで続くので、プレーヤーは画面の外（メインの下端）に置く */}
          {nowOpen && <NowPlaying onClose={closeNow} />}

          <PlayerBar
            nowOpen={nowOpen}
            onToggleNow={() => setNowOpen((v) => !v)}
            onReveal={(id) => {
              go("library");
              setReveal((r) => ({ id, n: (r?.n ?? 0) + 1 }));
            }}
          />
        </div>
        {overlayOpen && <div className="scrim" onClick={() => setDrawerOpen(false)} />}
      </div>
    </PlayerProvider>
  );
}

export default App;
