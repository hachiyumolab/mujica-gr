// 設定画面。音楽を聴くこと以外の管理は、すべてここにまとめる（サイドバーは音楽だけにするため）。
// タブ：
// ・一般：サーバーの接続先（接続を確認してから保存。つながっているかも見せる）・表示・キーボード操作・バージョン
// ・曲を追加：Qi Drive のフォルダを見て、曲を登録・アップロード・フォルダごと取り込む
// ・取り込み状況：フォルダの取り込みの進み具合と、停止・再開・失敗分の再試行
import { useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import "./Settings.css";
import type { ThemePref } from "../App";
import { QiDriveBrowser } from "./QiDriveBrowser";
import { ImportJobs } from "./ImportJobs";
import { DeviceSync } from "./DeviceSync";
import { checkHealth } from "../qiDrive/client";
import { loadBaseUrl, saveBaseUrl } from "../qiDrive/settings";

// テーマの選び方の表示名
const THEMES: { key: ThemePref; label: string }[] = [
  { key: "system", label: "OS に合わせる" },
  { key: "light", label: "ライト" },
  { key: "dark", label: "ダーク" },
];

// キーボード操作の一覧（PlayerContext・Library・TrackMenu で受け付けているもの）
const SHORTCUTS: { keys: string[]; label: string }[] = [
  { keys: ["スペース"], label: "再生／一時停止" },
  { keys: ["←", "→"], label: "5 秒戻る／進む" },
  { keys: ["⌘←", "⌘→"], label: "前の曲／次の曲" },
  { keys: ["/", "⌘F"], label: "検索欄へ移る" },
  { keys: ["⌘[", "⌘]"], label: "前のページへ戻る／次のページへ進む（Windows は Alt＋← →。マウスの戻る・進むボタンも使える）" },
  { keys: ["ダブルクリック", "Enter"], label: "曲を再生する（ジャケットの ▶ は 1 クリック）" },
  { keys: ["⌘A"], label: "表示中の曲をすべて選ぶ" },
  { keys: ["⌘クリック"], label: "曲を選ぶ／選ぶのをやめる（まとめて操作できる）" },
  { keys: ["Shift クリック"], label: "前に選んだ曲から、ここまでをまとめて選ぶ" },
  { keys: ["Esc"], label: "メニューやキューの一覧を閉じる・選択を外す" },
  { keys: ["⌘＋", "⌘−", "⌘0"], label: "表示を大きく／小さく／元の大きさに" },
];

// 設定のタブ
export type SettingsTab = "general" | "add" | "jobs" | "sync";

const TABS: { key: SettingsTab; label: string }[] = [
  { key: "general", label: "一般" },
  { key: "add", label: "曲を追加" },
  { key: "jobs", label: "取り込み状況" },
  { key: "sync", label: "この端末と同期" },
];

type Props = {
  tab: SettingsTab;
  onTab: (tab: SettingsTab) => void;
  themePref: ThemePref;
  onChooseTheme: (pref: ThemePref) => void;
  health: "checking" | "ok" | "ng" | null; // サーバーにつながるか（接続先が無ければ null）
  onBaseUrl: (value: string) => void;
  onJobStarted: () => void; // 取り込みを始めたとき（サイドバーの進み具合をすぐ出すため）
};

export function Settings({ tab, onTab, themePref, onChooseTheme, health, onJobStarted, onBaseUrl }: Props) {
  return (
    <div className="settings-wrap">
      <nav className="set-tabs" role="tablist" aria-label="設定の種類">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            className={tab === t.key ? "set-tab on" : "set-tab"}
            onClick={() => onTab(t.key)}
          >
            {t.label}
          </button>
        ))}
      </nav>
      {tab === "general" && <GeneralSettings themePref={themePref} onChooseTheme={onChooseTheme} health={health} onBaseUrl={onBaseUrl} />}
      {tab === "add" && (
        <QiDriveBrowser onOpenSettings={() => onTab("general")} onOpenJobs={() => onTab("jobs")} onJobStarted={onJobStarted} />
      )}
      {tab === "sync" && <DeviceSync baseUrl={loadBaseUrl()} />}
      {tab === "jobs" && <ImportJobs onOpenSettings={() => onTab("general")} onOpenQiDrive={() => onTab("add")} />}
    </div>
  );
}

// 「一般」のタブ
function GeneralSettings({
  themePref,
  onChooseTheme,
  health,
  onBaseUrl,
}: Pick<Props, "themePref" | "onChooseTheme" | "health" | "onBaseUrl">) {
  const [saved, setSaved] = useState(loadBaseUrl()); // 今保存されている接続先
  const [draft, setDraft] = useState(saved); // 入力欄の値（保存前）
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [version, setVersion] = useState<string | null>(null); // アプリのバージョン（Tauri の外では分からない）

  // アプリのバージョンを読む
  useEffect(() => {
    getVersion()
      .then(setVersion)
      .catch(() => setVersion(null));
  }, []);

  // 接続を確かめてから保存する（確かめられなければ保存しない）
  async function connectAndSave() {
    const value = draft.trim();
    setBusy(true);
    setMessage(null);
    try {
      await checkHealth(value);
      saveBaseUrl(value);
      onBaseUrl(value);
      setSaved(value);
      setMessage({ ok: true, text: "接続できました。この接続先を保存しました。" });
    } catch (e) {
      setMessage({ ok: false, text: `接続できませんでした：${String(e)}` });
    } finally {
      setBusy(false);
    }
  }

  // 保存した接続先を消して、この端末だけで使う
  function forget() {
    saveBaseUrl("");
    onBaseUrl("");
    setSaved("");
    setDraft("");
    setMessage({ ok: true, text: "接続先を消しました。この端末に取り込んだ曲を聴けます。" });
  }

  return (
    <section className="screen settings">
      <div className="card set-card">
        <div className="set-head">
          <h2>サーバーの接続先</h2>
          <p>Mujica API の URL です。ライブラリ・Qi Drive・取り込み状況は、この接続先を使います。</p>
        </div>

        {/* 今の状態 */}
        <div className="set-status">
          <span className={!saved ? "conn-dot" : health === "ng" ? "conn-dot ng" : health === "ok" ? "conn-dot ok" : "conn-dot checking"} aria-hidden="true" />
          {saved ? (
            <span>
              {health === "ng" ? "つながりません：" : health === "ok" ? "つながっています：" : "確かめています："}
              <code>{saved}</code>
            </span>
          ) : (
            <span>まだ保存されていません。この端末に取り込んだ曲を聴けます。</span>
          )}
        </div>

        <form
          className="set-form"
          onSubmit={(e) => {
            e.preventDefault();
            void connectAndSave();
          }}
        >
          <label className="set-label" htmlFor="settings-base-url">
            URL
          </label>
          <div className="set-row">
            <input
              id="settings-base-url"
              className="set-input"
              value={draft}
              placeholder="http://100.x.y.z:3920"
              spellCheck={false}
              autoComplete="off"
              onChange={(e) => setDraft(e.target.value)}
            />
            <button type="submit" className="btn primary" disabled={busy || !draft.trim() || draft.trim() === saved}>
              {busy ? "確認中…" : "接続を確認して保存"}
            </button>
          </div>
          {message && (
            <p className={message.ok ? "set-msg ok" : "set-msg ng"} role="status">
              {message.text}
            </p>
          )}
        </form>

        {saved && (
          <div className="set-foot">
            <button type="button" className="link" onClick={forget}>
              接続先を消す
            </button>
          </div>
        )}
      </div>

      {/* ===== 表示 ===== */}
      <div className="card set-card">
        <div className="set-head">
          <h2>表示</h2>
          <p>画面の明るさを選べます。上部の ☀／🌙 のボタンでも切り替えられます。</p>
        </div>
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

      {/* ===== キーボード操作 ===== */}
      <div className="card set-card">
        <div className="set-head">
          <h2>キーボード操作</h2>
          <p>文字を入力している欄の外で使えます。Windows では ⌘ の代わりに Ctrl を使います。</p>
        </div>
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

      {/* ===== このアプリについて ===== */}
      <div className="card set-card set-about">
        <span className="set-about-name">Mujic@ GR</span>
        <span className="set-about-ver">{version ? `バージョン ${version}` : "バージョン不明（ブラウザで表示中）"}</span>
      </div>
    </section>
  );
}
