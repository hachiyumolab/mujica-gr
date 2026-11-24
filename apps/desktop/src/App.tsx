import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { demoTracks } from "./demo";
import { SERVER_KEY, removeTrack, serverAddress } from "./mujica";
import type { ImportJob, Track } from "./mujica";
import { Player, usePlayback } from "./Player";
import { forgetDemoPlaylistTrack } from "./playlists";
import { Playlists } from "./screens/Playlists";
import { History } from "./screens/History";
import { Home } from "./screens/Home";
import { Imports } from "./screens/Imports";
import { Settings } from "./screens/Settings";
import { Source } from "./screens/Source";
import "./App.css";

type NavKey = "playlists" | "history" | "library" | "source" | "imports" | "settings";

const NAV: { key: NavKey; label: string; icon: ReactNode }[] = [
  {
    key: "library",
    label: "ライブラリ",
    icon: <path d="M4 5h3v14H4zM10 5h3v14h-3zM16 5l3-1 4 14-3 1z" />,
  },
  {
    key: "playlists",
    label: "プレイリスト",
    icon: <path d="M3 6h13M3 11h10M3 16h6m6-4v8l6-4z" />,
  },
  {
    key: "history",
    label: "再生履歴",
    icon: <><circle cx="12" cy="12" r="9" /><path d="M12 6v6l4 2" /></>,
  },
  {
    key: "source",
    label: "Qi Drive",
    icon: <path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />,
  },
  {
    key: "imports",
    label: "取り込み状況",
    icon: <path d="M12 3v12m-4-4 4 4 4-4M5 15v5h14v-5" />,
  },
  {
    key: "settings",
    label: "接続設定",
    icon: <><path d="M4 6h16M4 12h16M4 18h16" /><path d="M8 4v4m8 2v4m-6 2v4" /></>,
  },
];

function initialServerUrl() {
  const stored = localStorage.getItem(SERVER_KEY);
  if (!stored) return "";
  try {
    return serverAddress(stored);
  } catch {
    return "";
  }
}

function App() {
  const [serverUrl, setServerUrl] = useState(initialServerUrl);
  const [demo, setDemo] = useState(!serverUrl);
  const [demoLibrary, setDemoLibrary] = useState(() => demoTracks.slice(0, 3));
  const [active, setActive] = useState<NavKey>("library");
  const [startedJob, setStartedJob] = useState<ImportJob>();
  const [collapsed, setCollapsed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [width, setWidth] = useState(() => window.innerWidth);
  const [theme, setTheme] = useState<"light" | "dark">(() =>
    window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light",
  );
  const playback = usePlayback(serverUrl, demo);

  const narrow = width < 640;
  const medium = width >= 640 && width < 1024;
  const wide = width >= 1024;
  const rail = (wide && collapsed) || (medium && !drawerOpen);
  const overlay = drawerOpen && !wide;

  useEffect(() => {
    const resize = () => setWidth(window.innerWidth);
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);

  useEffect(() => {
    setDrawerOpen(false);
    if (wide) setCollapsed(false);
  }, [wide, medium, narrow]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    if (!overlay) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDrawerOpen(false);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [overlay]);

  function navigate(destination: NavKey) {
    if (destination !== "imports") setStartedJob(undefined);
    setActive(destination);
    setDrawerOpen(false);
  }

  function saveServer(address: string) {
    if (demo || address !== serverUrl) playback.reset();
    localStorage.setItem(SERVER_KEY, address);
    setServerUrl(address);
    setDemo(false);
    navigate("library");
  }

  function openDemo() {
    playback.reset();
    setDemo(true);
    navigate("library");
  }

  function onImported(track: Track) {
    if (demo) {
      setDemoLibrary((tracks) => tracks.some((entry) => entry.id === track.id) ? tracks : [...tracks, track]);
    }
  }

  async function onRemove(track: Track) {
    if (demo) {
      forgetDemoPlaylistTrack(track.id);
      setDemoLibrary((tracks) => tracks.filter((entry) => entry.id !== track.id));
    } else {
      await removeTrack(serverUrl, track.id);
    }
    playback.forgetTrack(track.id);
  }

  const appClass = [
    "app",
    rail && "collapsed",
    medium && "medium",
    narrow && "mobile",
    overlay && "drawer-open",
  ].filter(Boolean).join(" ");
  const title = NAV.find(({ key }) => active === key)?.label;
  const libraryKey = demo ? "demo" : serverUrl;

  return (
    <div className={appClass}>
      <aside className="side" inert={narrow && !overlay}>
        <div className="brand">
          <button
            className="mark brand-toggle"
            aria-label="サイドバーを開く"
            disabled={!rail}
            onClick={() => medium ? setDrawerOpen(true) : setCollapsed(false)}
          >
            <span className="mark-hint" aria-hidden="true">»</span>
          </button>
          <span className="wordmark"><span className="g">Mujic</span>@ GR</span>
          {wide && !rail && (
            <button className="collapse" aria-label="サイドバーを閉じる" onClick={() => setCollapsed(true)}>
              <span aria-hidden="true">‹</span>
            </button>
          )}
        </div>

        <nav className="navscroll" aria-label="メインメニュー">
          {NAV.filter(({ key }) => !demo || (key !== "imports" && key !== "history")).map(({ key, label, icon }) => (
            <button
              key={key}
              className={key === active ? "nav active" : "nav"}
              data-label={label}
              aria-label={label}
              aria-current={key === active ? "page" : undefined}
              onClick={() => navigate(key)}
            >
              <svg className="ic" viewBox="0 0 24 24" aria-hidden="true">{icon}</svg>
              <span className="lbl">{label}</span>
            </button>
          ))}
        </nav>
        <button className="cta" aria-label="曲を追加" onClick={() => navigate("source")}>
          <span aria-hidden="true">＋</span>
          <span className="lbl">曲を追加</span>
        </button>
      </aside>

      <main className="main" inert={overlay}>
        <header className="topbar">
          <button className="hamburger" aria-label="メニューを開く" onClick={() => setDrawerOpen(true)}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16" /></svg>
          </button>
          <h1>{title}</h1>
          <span className="grow" />
          {demo && (
            <button className="pill demo-label" title="サーバー接続を設定" onClick={() => navigate("settings")}>デモモード</button>
          )}
          <button
            className="tgl"
            aria-label="ライト・ダークを切り替える"
            title="ライト・ダークを切り替える"
            onClick={() => setTheme((previous) => previous === "dark" ? "light" : "dark")}
          >
            <span aria-hidden="true">{theme === "dark" ? "☾" : "☀"}</span>
          </button>
        </header>

        <div className="content">
          {active === "library" && (
            <Home
              key={libraryKey}
              url={serverUrl}
              demo={demo}
              demoLibrary={demoLibrary}
              activeId={playback.track?.id}
              playing={playback.playing}
              onPlay={playback.start}
              onAdd={() => navigate("source")}
              onRemove={onRemove}
              onUpdated={playback.updateTrack}
            />
          )}
          {active === "playlists" && (
            <Playlists key={libraryKey} url={serverUrl} demo={demo} demoLibrary={demoLibrary} onPlay={playback.start} />
          )}
          {active === "history" && !demo && (
            <History key={libraryKey} url={serverUrl} latest={playback.latestHistory}
              writeError={playback.historyError} onPlay={playback.start} />
          )}
          {active === "settings" && <Settings url={serverUrl} demo={demo} onSave={saveServer} onDemo={openDemo} />}
          {active === "source" && (
            <Source
              key={libraryKey}
              url={serverUrl}
              demo={demo}
              demoLibrary={demoLibrary}
              onImported={onImported}
              onLibrary={() => navigate("library")}
              onJobStarted={(job) => {
                setStartedJob(job);
                navigate("imports");
              }}
              onJobs={() => navigate("imports")}
            />
          )}
          {active === "imports" && !demo && (
            <Imports
              url={serverUrl}
              startedJob={startedJob}
              onBrowse={() => navigate("source")}
              onLibrary={() => navigate("library")}
            />
          )}
        </div>
        <Player playback={playback} url={serverUrl} demo={demo} />
      </main>
      {overlay && <button className="scrim" aria-label="メニューを閉じる" onClick={() => setDrawerOpen(false)} />}
    </div>
  );
}

export default App;
