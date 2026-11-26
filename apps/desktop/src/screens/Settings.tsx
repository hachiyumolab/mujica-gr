// 設定（管理はすべてここ）。左に項目、右に中身（Windows の設定・macOS のシステム設定と同じ形）。
// 項目の並びは作業の順：つなぐ → 曲を足す → 進み具合を見る → 端末と合わせる → 見た目 → 操作の一覧 → 説明。
// 前の項目ができないと次ができない順でもある。根拠は docs/desktop-ux.md 7 章。
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { getVersion } from "@tauri-apps/api/app";
import "./Settings.css";
import type { ThemePref } from "../App";
import type { SettingsSection } from "./nav";
import { checkHealth } from "../qiDrive/client";
import { saveBaseUrl } from "../qiDrive/settings";
import { QiDriveBrowser } from "./QiDriveBrowser";
import { ImportJobs } from "./ImportJobs";
import { DeviceSync } from "./settings/DeviceSync";
import { ContrastIcon, FolderIcon, ImportIcon, InfoIcon, KeyboardIcon, LinkIcon, SyncIcon } from "../icons";

// 設定の項目。まとまり（サーバー・この端末・アプリ）の見出しを付けて、目で探しやすくする
const SECTIONS: { group: string; items: { key: SettingsSection; label: string; icon: ReactNode; lead: string }[] }[] = [
  {
    group: "サーバー",
    items: [
      { key: "connection", label: "接続", icon: <LinkIcon />, lead: "Mujica サーバーの接続先です。Qi Drive の閲覧・曲の再生・取り込みは、この接続先を通して行います。" },
      { key: "qidrive", label: "Qi Drive から追加", icon: <FolderIcon />, lead: "Qi Drive のフォルダを開いて、曲をライブラリに追加します。音声ファイルは Qi Drive に置いたまま使います。" },
      { key: "jobs", label: "取り込み状況", icon: <ImportIcon />, lead: "フォルダの取り込みの進み具合です。停止・再開・失敗した分のやり直しができます。" },
    ],
  },
  {
    group: "この端末",
    items: [
      { key: "sync", label: "この端末と同期", icon: <SyncIcon />, lead: "この端末のライブラリと、サーバーのライブラリを合わせます。" },
    ],
  },
  {
    group: "アプリ",
    items: [
      { key: "appearance", label: "表示", icon: <ContrastIcon />, lead: "画面の明るさを選べます。上部のバーの右端のボタンでも切り替えられます。" },
      { key: "keys", label: "キーボード操作", icon: <KeyboardIcon />, lead: "文字を入力している欄の外で使えます。Windows では ⌘ の代わりに Ctrl を使います。" },
      { key: "about", label: "このアプリについて", icon: <InfoIcon />, lead: "" },
    ],
  },
];

// テーマの選び方の表示名
const THEMES: { key: ThemePref; label: string }[] = [
  { key: "system", label: "OS に合わせる" },
  { key: "light", label: "ライト" },
  { key: "dark", label: "ダーク" },
];

// キーボード操作の一覧（受け付けているもの。並びは よく使う順：再生 → 移動 → 選択 → 閉じる）
const SHORTCUTS: { keys: string[]; label: string }[] = [
  { keys: ["スペース"], label: "再生／一時停止" },
  { keys: ["←", "→"], label: "5 秒戻る／進む" },
  { keys: ["⌘←", "⌘→"], label: "前の曲／次の曲" },
  { keys: ["/", "⌘F"], label: "検索欄へ移る（Esc で検索をやめる）" },
  { keys: ["Alt+←", "Alt+→"], label: "前の画面に戻る／進む（⌘[ ⌘] とマウスの戻る・進むボタンでも）" },
  { keys: ["↑", "↓"], label: "曲の表で、行を移る（Shift を押しながらで、選ぶ範囲を広げる）" },
  { keys: ["Enter"], label: "曲の表で、選んでいる行から再生する" },
  { keys: ["⌘クリック"], label: "曲を選ぶ／選ぶのをやめる（まとめて操作できる）" },
  { keys: ["Shift クリック"], label: "前に選んだ曲から、ここまでをまとめて選ぶ" },
  { keys: ["⌘A"], label: "曲の表で、表示中の曲をすべて選ぶ" },
  { keys: ["Shift+F10"], label: "曲の表で、行のメニューを開く（右クリックと同じ）" },
  { keys: ["Esc"], label: "メニューや小さな窓を閉じる → 選択を外す（手前のものから）" },
];

type Props = {
  section: SettingsSection;
  onSection: (section: SettingsSection) => void;
  baseUrl: string;
  onBaseUrlChange: (url: string) => void;
  themePref: ThemePref;
  onChooseTheme: (pref: ThemePref) => void;
};

export function Settings({ section, onSection, baseUrl, onBaseUrlChange, themePref, onChooseTheme }: Props) {
  const current = SECTIONS.flatMap((g) => g.items).find((i) => i.key === section) ?? SECTIONS[0].items[0];

  return (
    <section className="view settings">
      <h1 className="settings-title">設定</h1>
      <div className="settings-layout">
        {/* ===== 左：項目 ===== */}
        <nav className="settings-nav" aria-label="設定の項目">
          {SECTIONS.map((group) => (
            <div key={group.group} className="settings-group">
              <div className="settings-group-label">{group.group}</div>
              {group.items.map((item) => (
                <button
                  type="button"
                  key={item.key}
                  className={item.key === current.key ? "settings-item on" : "settings-item"}
                  aria-current={item.key === current.key ? "page" : undefined}
                  onClick={() => onSection(item.key)}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              ))}
            </div>
          ))}
        </nav>

        {/* ===== 右：中身 ===== */}
        <div className="settings-body">
          <header className="settings-head">
            <h2>{current.label}</h2>
            {current.lead && <p>{current.lead}</p>}
          </header>
          {current.key === "connection" && <ConnectionSection baseUrl={baseUrl} onBaseUrlChange={onBaseUrlChange} />}
          {current.key === "qidrive" && (
            <QiDriveBrowser onOpenSettings={() => onSection("connection")} onOpenJobs={() => onSection("jobs")} />
          )}
          {current.key === "jobs" && <ImportJobs onOpenSettings={() => onSection("connection")} onOpenQiDrive={() => onSection("qidrive")} />}
          {current.key === "sync" && <DeviceSync onOpenConnection={() => onSection("connection")} />}
          {current.key === "appearance" && (
            <div className="card set-card">
              <div className="seg" role="radiogroup" aria-label="テーマ">
                {THEMES.map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    role="radio"
                    aria-checked={themePref === t.key}
                    className={themePref === t.key ? "on" : ""}
                    onClick={() => onChooseTheme(t.key)}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>
          )}
          {current.key === "keys" && (
            <div className="card set-card">
              <dl className="set-keys">
                {SHORTCUTS.map((k) => (
                  <div key={k.label} className="set-key-row">
                    <dt>
                      {k.keys.map((key) => (
                        <kbd key={key}>{key}</kbd>
                      ))}
                    </dt>
                    <dd>{k.label}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
          {current.key === "about" && <AboutSection />}
        </div>
      </div>
    </section>
  );
}

// 接続：Mujica API の URL を入力し、接続を確かめてから保存する（確かめられなければ保存しない）
function ConnectionSection({ baseUrl, onBaseUrlChange }: { baseUrl: string; onBaseUrlChange: (url: string) => void }) {
  const [draft, setDraft] = useState(baseUrl); // 入力欄の値（保存前）
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  async function connectAndSave() {
    const value = draft.trim();
    setBusy(true);
    setMessage(null);
    try {
      await checkHealth(value);
      saveBaseUrl(value);
      onBaseUrlChange(value);
      setMessage({ ok: true, text: "接続できました。この接続先を保存しました。" });
    } catch (e) {
      setMessage({ ok: false, text: `接続できませんでした：${String(e)}` });
    } finally {
      setBusy(false);
    }
  }

  // 保存した接続先を消して、デモに戻す
  function forget() {
    saveBaseUrl("");
    onBaseUrlChange("");
    setDraft("");
    setMessage({ ok: true, text: "接続先を消しました。サーバーを使わないデモで動きます。" });
  }

  return (
    <div className="card set-card">
      {/* 今の状態（丸の色はサイドバーの左下と同じ） */}
      <div className="set-status">
        <span className={baseUrl ? "conn-dot ok" : "conn-dot demo"} aria-hidden="true" />
        {baseUrl ? (
          <span>
            保存中の接続先：<code>{baseUrl}</code>
          </span>
        ) : (
          <span>まだ保存されていません。接続先が無いあいだは、デモの曲で試せます。</span>
        )}
      </div>

      <form
        className="set-form"
        onSubmit={(e) => {
          e.preventDefault();
          void connectAndSave();
        }}
      >
        <label className="field-label" htmlFor="settings-base-url">
          URL
        </label>
        <div className="field-row">
          <input
            id="settings-base-url"
            className="field-input mono"
            value={draft}
            placeholder="http://100.x.y.z:3920"
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => setDraft(e.target.value)}
          />
          <button type="submit" className="btn primary" disabled={busy || !draft.trim() || draft.trim() === baseUrl}>
            {busy ? "確認中…" : "接続を確認して保存"}
          </button>
        </div>
        <p className="field-hint">Tailscale の中の Mujica サーバーのアドレスです（例：http://100.64.0.1:3920）。</p>
        {message && (
          <p className={message.ok ? "set-msg ok" : "set-msg ng"} role="status">
            {message.text}
          </p>
        )}
      </form>

      {baseUrl && (
        <div className="set-foot">
          <button type="button" className="link" onClick={forget}>
            接続先を消してデモに戻す
          </button>
        </div>
      )}
    </div>
  );
}

// このアプリについて（名前とバージョン）
function AboutSection() {
  const [version, setVersion] = useState<string | null>(null); // Tauri の外では分からない

  useEffect(() => {
    getVersion()
      .then(setVersion)
      .catch(() => setVersion(null));
  }, []);

  return (
    <div className="card set-card set-about">
      <span className="set-about-name">Mujic@ GR</span>
      <span className="set-about-ver">{version ? `バージョン ${version}` : "バージョン不明（ブラウザで表示中）"}</span>
      <p className="set-muted">Qi Drive（自宅サーバー）の音楽を、Windows・macOS・Android・iPhone で聴くための、自分専用の音楽アプリです。</p>
    </div>
  );
}
