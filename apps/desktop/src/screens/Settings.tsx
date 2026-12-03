// 設定画面。音楽を聴くこと以外の管理は、すべてここにまとめる（サイドバーは音楽だけにするため）。
// タブ：
// ・一般：接続先・表示・キーボード操作・バージョン
// ・再生：曲間トランジションと音量ノーマライズ
// ・曲を追加：Qi Drive のフォルダを見て、曲を登録・アップロード・フォルダごと取り込む
// ・取り込み状況：フォルダの取り込みの進み具合と、停止・再開・失敗分の再試行
import { useEffect, useId, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import "./Settings.css";
import type { ThemePref } from "../App";
import type { PlaybackPreferences } from "../player/playbackPreferences";
import { QiDriveBrowser } from "./QiDriveBrowser";
import { ImportJobs } from "./ImportJobs";
import { DeviceSync } from "./DeviceSync";
import { checkHealth, deleteOffline, offlineFiles } from "../qiDrive/client";
import { loadBaseUrl, saveBaseUrl } from "../qiDrive/settings";
import { diagnosticsText } from "../qiDrive/diagnostics";
import { applyZoom, loadZoom, saveZoom, stepZoom, ZOOM_DEFAULT, ZOOM_MAX, ZOOM_MIN } from "../zoom";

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
export type SettingsTab = "general" | "display" | "playback" | "add" | "jobs" | "sync";

const TABS: { key: SettingsTab; label: string }[] = [
  { key: "general", label: "一般" },
  { key: "display", label: "表示" },
  { key: "playback", label: "再生" },
  { key: "add", label: "曲を追加" },
  { key: "jobs", label: "取り込み状況" },
  { key: "sync", label: "この端末と同期" },
];

type Props = {
  tab: SettingsTab;
  onTab: (tab: SettingsTab) => void;
  themePref: ThemePref;
  onChooseTheme: (pref: ThemePref) => void;
  artworkBackground: boolean;
  onChooseArtworkBackground: (enabled: boolean) => void;
  playbackPreferences: PlaybackPreferences;
  onChoosePlaybackPreferences: (next: PlaybackPreferences) => void;
  health: "checking" | "ok" | "ng" | null; // サーバーにつながるか（接続先が無ければ null）
  onBaseUrl: (value: string) => void;
  onJobStarted: () => void; // 取り込みを始めたとき（サイドバーの進み具合をすぐ出すため）
};

export function Settings({
  tab, onTab, themePref, onChooseTheme, artworkBackground, onChooseArtworkBackground,
  playbackPreferences, onChoosePlaybackPreferences, health, onJobStarted, onBaseUrl,
}: Props) {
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
      {tab === "general" && (
        <GeneralSettings health={health} onBaseUrl={onBaseUrl} />
      )}
      {tab === "display" && (
        <DisplaySettings
          themePref={themePref} onChooseTheme={onChooseTheme}
          artworkBackground={artworkBackground} onChooseArtworkBackground={onChooseArtworkBackground}
        />
      )}
      {tab === "playback" && (
        <section className="screen settings" aria-label="再生設定">
          <div className="card set-card set-playback">
            <SettingSwitch
              label="オートミックス"
              description="曲の終わりと次の曲の始まりの音量・無音を測って、重ね方を曲ごとに変えてなめらかにつなぎます。再生キューの上からも切り替えられます。"
              enabled={playbackPreferences.transition}
              onChange={(transition) => onChoosePlaybackPreferences({ ...playbackPreferences, transition })}
            />
            <SettingSwitch
              label="音量ノーマライズ"
              description="音量を計測できた曲の再生音量を調整し、曲ごとの差を抑えます。"
              enabled={playbackPreferences.normalize}
              onChange={(normalize) => onChoosePlaybackPreferences({ ...playbackPreferences, normalize })}
            />
          </div>
        </section>
      )}
      {tab === "add" && (
        <QiDriveBrowser onOpenSettings={() => onTab("general")} onOpenJobs={() => onTab("jobs")} onJobStarted={onJobStarted} />
      )}
      {tab === "sync" && <DeviceSync baseUrl={loadBaseUrl()} />}
      {tab === "jobs" && <ImportJobs onOpenSettings={() => onTab("general")} onOpenQiDrive={() => onTab("add")} />}
    </div>
  );
}

function SettingSwitch({ label, description, enabled, onChange }: {
  label: string;
  description: string;
  enabled: boolean;
  onChange: (enabled: boolean) => void;
}) {
  const id = useId();
  const descriptionId = `${id}-description`;
  return (
    <label className="set-switch">
      <span className="set-switch-copy">
        <span className="set-label" id={id}>{label}</span>
        <span className="set-switch-description" id={descriptionId}>{description}</span>
      </span>
      <span className="set-switch-control">
        <input type="checkbox" role="switch" checked={enabled} aria-labelledby={id} aria-describedby={descriptionId}
          onChange={(e) => onChange(e.currentTarget.checked)} />
        <span aria-hidden="true" className="set-switch-track" />
      </span>
    </label>
  );
}

// 「表示」のタブ：テーマ・表示の大きさ・ジャケット色の背景
function DisplaySettings({
  themePref,
  onChooseTheme,
  artworkBackground,
  onChooseArtworkBackground,
}: Pick<Props, "themePref" | "onChooseTheme" | "artworkBackground" | "onChooseArtworkBackground">) {
  const [zoom, setZoom] = useState(loadZoom()); // 表示の大きさ（1 が 100%）

  // 表示の大きさを変える（保存して、アプリに反映する）
  function changeZoom(next: number) {
    setZoom(next);
    saveZoom(next);
    void applyZoom(next);
  }

  return (
    <section className="screen settings" aria-label="表示設定">
      <div className="card set-card">
        <span className="set-label">テーマ</span>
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

        {/* 文字と部品の大きさ（⌘＋ ⌘− ⌘0 と同じ。ここからも変えられるように） */}
        <div className="set-zoom" role="group" aria-label="表示の大きさ">
          <span className="set-label">大きさ</span>
          <button type="button" className="btn" disabled={zoom <= ZOOM_MIN} onClick={() => changeZoom(stepZoom(zoom, -1))}>
            小さく
          </button>
          <span className="set-zoom-value">{Math.round(zoom * 100)}%</span>
          <button type="button" className="btn" disabled={zoom >= ZOOM_MAX} onClick={() => changeZoom(stepZoom(zoom, 1))}>
            大きく
          </button>
          <button type="button" className="link" disabled={zoom === ZOOM_DEFAULT} onClick={() => changeZoom(ZOOM_DEFAULT)}>
            元に戻す
          </button>
        </div>
        <div className="set-divider">
          <SettingSwitch
            label="ジャケット色の背景"
            description="再生中のジャケットの色を、プレーヤー全体に淡く重ねます。"
            enabled={artworkBackground}
            onChange={onChooseArtworkBackground}
          />
        </div>
      </div>
    </section>
  );
}

// 「一般」のタブ
function GeneralSettings({ health, onBaseUrl }: Pick<Props, "health" | "onBaseUrl">) {
  const [saved, setSaved] = useState(loadBaseUrl()); // 今保存されている接続先
  const [draft, setDraft] = useState(saved); // 入力欄の値（保存前）
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [version, setVersion] = useState<string | null>(null); // アプリのバージョン（Tauri の外では分からない）
  const [copied, setCopied] = useState<string | null>(null); // 診断情報のコピーの結果

  // アプリのバージョンを読む
  useEffect(() => {
    getVersion()
      .then(setVersion)
      .catch(() => setVersion(null));
  }, []);

  // 診断情報を、クリップボードにコピーする（不具合の報告に貼れるように）
  async function copyDiagnostics() {
    const text = diagnosticsText({
      version,
      platform: navigator.platform,
      userAgent: navigator.userAgent,
      baseUrl: saved,
      zoom: loadZoom(),
    });
    try {
      await navigator.clipboard.writeText(text);
      setCopied("診断情報をコピーしました。");
    } catch {
      setCopied("コピーできませんでした。");
    }
  }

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

      {/* ===== 端末に保存した曲 ===== */}
      <OfflineSettings />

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
        <div className="set-foot">
          <button type="button" className="link" onClick={() => void copyDiagnostics()}>
            診断情報をコピー
          </button>
          {copied && <span className="set-msg" role="status">{copied}</span>}
        </div>
      </div>
    </section>
  );
}

// 端末に保存した曲（通信なしで聴くための保存）の件数と、まとめて消す操作。
// 消しても、Mujica の曲や Qi Drive のファイルは消えない。
function OfflineSettings() {
  const [count, setCount] = useState<number | null>(null); // 保存している曲の数（読めなければ null）
  const [confirming, setConfirming] = useState(false); // 「すべて消す」の確認（二度押しで実行）
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  // 保存の件数を読む
  useEffect(() => {
    offlineFiles()
      .then((files) => setCount(Object.keys(files).length))
      .catch(() => setCount(null));
  }, []);

  // 保存した曲を、すべて端末から消す
  async function clearAll() {
    setBusy(true);
    setMessage(null);
    try {
      const ids = Object.keys(await offlineFiles());
      for (const id of ids) await deleteOffline(id);
      setCount(0);
      setConfirming(false);
      setMessage(`${ids.length} 曲の保存を消しました。曲や Qi Drive のファイルは消えていません。`);
    } catch (e) {
      setMessage(`消せませんでした：${String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card set-card">
      <div className="set-head">
        <h2>端末に保存した曲</h2>
        <p>通信がなくても聴けるように、端末に保存した曲です。消しても、Mujica の曲や Qi Drive のファイルは消えません。</p>
      </div>
      <div className="set-status">
        <span>
          {count === null ? "この環境では確認できません（アプリで開くと分かります）" : `${count} 曲を保存しています`}
        </span>
      </div>
      {count !== null && count > 0 && (
        <div className="set-foot">
          {confirming ? (
            <>
              <button type="button" className="btn danger" disabled={busy} onClick={() => void clearAll()}>
                {busy ? "消しています…" : "本当に消す"}
              </button>
              <button type="button" className="link" disabled={busy} onClick={() => setConfirming(false)}>
                やめる
              </button>
            </>
          ) : (
            <button type="button" className="link" onClick={() => setConfirming(true)}>
              すべて消す
            </button>
          )}
        </div>
      )}
      {message && (
        <p className="set-msg" role="status">
          {message}
        </p>
      )}
    </div>
  );
}
