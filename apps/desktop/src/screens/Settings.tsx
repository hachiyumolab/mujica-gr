// 設定画面。音楽を聴くこと以外の管理は、すべてここにまとめる（サイドバーは音楽だけにするため）。
// タブ：
// ・一般：接続先・表示・キーボード操作・バージョン
// ・再生：曲間トランジションと音量ノーマライズ
// ・曲を追加：Qi Drive のフォルダを見て、曲を登録・アップロード・フォルダごと取り込む
// ・取り込み状況：フォルダの取り込みの進み具合と、停止・再開・失敗分の再試行
import { useEffect, useId, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import "./Settings.css";
import { saveDopagaki, useDopagaki } from "../Dopagaki";
import { DopagakiSlider } from "../DopagakiSlider";
import { THEMES, THEME_CHOICES, type ThemeAppearance, type ThemePref, type ThemeTone } from "../themes";
import { ARTWORK_BLUR_MAX, ARTWORK_BLUR_MIN, MIX_MODES, mixModeOf, withMixMode, type PlaybackPreferences } from "../player/playbackPreferences";
import { QiDriveBrowser } from "./QiDriveBrowser";
import { ImportJobs } from "./ImportJobs";
import { DeviceSync } from "./DeviceSync";
import { checkHealth } from "../qiDrive/client";
import { DataSettings } from "./DataSettings";
import { loadBaseUrl, saveBaseUrl } from "../qiDrive/settings";
import { diagnosticsText } from "../qiDrive/diagnostics";
import { applyZoom, loadZoom, saveZoom, stepZoom, ZOOM_DEFAULT, ZOOM_MAX, ZOOM_MIN } from "../zoom";
import { CheckIcon, PlayIcon } from "../icons";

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
  { keys: ["⌘⌫"], label: "選んだプレイリストを削除する（確認の窓が出る。Windows は Delete キー）" },
  { keys: ["⌘＋", "⌘−", "⌘0"], label: "表示を大きく／小さく／元の大きさに" },
];

// 設定のタブ
export type SettingsTab = "general" | "display" | "playback" | "data" | "add" | "jobs" | "sync";

const TABS: { key: SettingsTab; label: string }[] = [
  { key: "general", label: "一般" },
  { key: "display", label: "表示" },
  { key: "playback", label: "再生" },
  { key: "data", label: "データ" },
  { key: "add", label: "曲を追加" },
  { key: "jobs", label: "取り込み状況" },
  { key: "sync", label: "この端末と同期" },
];
const APPEARANCES: { value: ThemeAppearance; label: string }[] = [
  { value: "system", label: "OS に合わせる" },
  { value: "light", label: "ライト" },
  { value: "dark", label: "ダーク" },
];

type Props = {
  tab: SettingsTab;
  onTab: (tab: SettingsTab) => void;
  themePref: ThemePref;
  themeTone: ThemeTone;
  onChooseTheme: (pref: ThemePref) => void;
  artworkBackground: boolean;
  onChooseArtworkBackground: (enabled: boolean) => void;
  artworkBlur: number;
  onChooseArtworkBlur: (blur: number) => void;
  playbackPreferences: PlaybackPreferences;
  onChoosePlaybackPreferences: (next: PlaybackPreferences) => void;
  health: "checking" | "ok" | "ng" | null; // サーバーにつながるか（接続先が無ければ null）
  onBaseUrl: (value: string) => void;
  onJobStarted: () => void; // 取り込みを始めたとき（サイドバーの進み具合をすぐ出すため）
};

export function Settings({
  tab, onTab, themePref, themeTone, onChooseTheme, artworkBackground, onChooseArtworkBackground,
  artworkBlur, onChooseArtworkBlur,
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
          themePref={themePref} themeTone={themeTone} onChooseTheme={onChooseTheme}
          artworkBackground={artworkBackground} onChooseArtworkBackground={onChooseArtworkBackground}
          artworkBlur={artworkBlur} onChooseArtworkBlur={onChooseArtworkBlur}
        />
      )}
      {tab === "playback" && (
        <section className="screen settings" aria-label="再生設定">
          <div className="card set-card set-playback">
            <MixModeChoice preferences={playbackPreferences} onChoose={onChoosePlaybackPreferences} />
            <SettingSwitch
              label="音量ノーマライズ"
              description="音量を計測できた曲の再生音量を調整し、曲ごとの差を抑えます。"
              enabled={playbackPreferences.normalize}
              onChange={(normalize) => onChoosePlaybackPreferences({ ...playbackPreferences, normalize })}
            />
          </div>
        </section>
      )}
      {tab === "data" && <DataSettings />}
      {tab === "add" && (
        <QiDriveBrowser onOpenSettings={() => onTab("general")} onOpenJobs={() => onTab("jobs")} onJobStarted={onJobStarted} />
      )}
      {tab === "sync" && <DeviceSync baseUrl={loadBaseUrl()} />}
      {tab === "jobs" && <ImportJobs onOpenSettings={() => onTab("general")} onOpenQiDrive={() => onTab("add")} />}
    </div>
  );
}

function SettingSwitch({ label, description, enabled, onChange, dopa }: {
  label: string;
  description: string;
  enabled: boolean;
  onChange: (enabled: boolean) => void;
  dopa?: string; // ドパガキモードで、専用の光り方にするときの印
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
        <input type="checkbox" role="switch" checked={enabled} aria-labelledby={id} aria-describedby={descriptionId} data-dopa={dopa}
          onChange={(e) => onChange(e.currentTarget.checked)} />
        <span aria-hidden="true" className="set-switch-track" />
      </span>
    </label>
  );
}

// 「表示」のタブ：テーマ・表示の大きさ・ジャケット色の背景
function DisplaySettings({
  themePref,
  themeTone,
  onChooseTheme,
  artworkBackground,
  onChooseArtworkBackground,
  artworkBlur,
  onChooseArtworkBlur,
}: Pick<Props, "themePref" | "themeTone" | "onChooseTheme" | "artworkBackground" | "onChooseArtworkBackground" | "artworkBlur" | "onChooseArtworkBlur">) {
  const [zoom, setZoom] = useState(loadZoom()); // 表示の大きさ（1 が 100%）
  const themeRadioName = useId();
  const appearanceRadioName = useId();

  // 表示の大きさを変える（保存して、アプリに反映する）
  function changeZoom(next: number) {
    setZoom(next);
    saveZoom(next);
    void applyZoom(next);
  }

  return (
    <section className="screen settings" aria-label="表示設定">
      <div className="card set-card">
        <fieldset className="set-themes">
          <legend className="set-label">明るさ</legend>
          <div className="set-appearance">
            {APPEARANCES.map(({ value, label }) => (
              <label className="set-theme set-appearance-option" key={value}>
                <input type="radio" name={appearanceRadioName} value={value}
                  checked={themePref.appearance === value} onChange={() => onChooseTheme({ ...themePref, appearance: value })} />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className="set-themes">
          <legend className="set-label">テーマ</legend>
          <div className="set-theme-grid">
            {THEME_CHOICES.map((key) => (
              <label className="set-theme" key={key}>
                <input type="radio" name={themeRadioName} value={key} checked={themePref.theme === key}
                  onChange={() => onChooseTheme({ ...themePref, theme: key })} />
                <span className="set-theme-card">
                  <span className="set-theme-preview" data-theme-preview="" data-theme={key} data-tone={themeTone} aria-hidden="true">
                    <span className="set-theme-preview-sidebar" />
                    <span className="set-theme-preview-content">
                      <span className="set-theme-preview-lines" />
                      <span className="set-theme-preview-play"><PlayIcon /></span>
                    </span>
                  </span>
                  <span className="set-theme-name">{THEMES[key]}<CheckIcon /></span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <DopagakiSettings />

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
          <label className="set-range">
            <span className="set-label">背景のぼかし</span>
            <input
              type="range"
              min={ARTWORK_BLUR_MIN}
              max={ARTWORK_BLUR_MAX}
              value={artworkBlur}
              aria-valuetext={`${artworkBlur} ピクセル`}
              disabled={!artworkBackground}
              onChange={(event) => onChooseArtworkBlur(event.currentTarget.valueAsNumber)}
            />
            <span className="set-range-value" aria-hidden="true">{artworkBlur} px</span>
          </label>
        </div>
      </div>
    </section>
  );
}

// 曲のつなぎ方（オフ／AutoMix／Dpgk-Remix）。明るさと同じ、3 つから選ぶボタン。再生キューの上からも変えられる
function MixModeChoice({ preferences, onChoose }: { preferences: PlaybackPreferences; onChoose: (next: PlaybackPreferences) => void }) {
  const name = useId();
  const mode = mixModeOf(preferences);
  const chosen = MIX_MODES.find((m) => m.value === mode);
  return (
    <fieldset className="set-themes set-mix">
      <legend className="set-label">曲のつなぎ方</legend>
      <div className="set-appearance">
        {MIX_MODES.map(({ value, label }) => (
          <label className="set-theme set-appearance-option" key={value} data-dopa="automix" data-mix={value}>
            <input type="radio" name={name} value={value} checked={mode === value} onChange={() => onChoose(withMixMode(preferences, value))} />
            <span>{label}</span>
          </label>
        ))}
      </div>
      <p className="set-switch-description">{chosen?.description} 再生キューの上からも切り替えられます。</p>
    </fieldset>
  );
}

function DopagakiSettings() {
  const preferences = useDopagaki();
  return (
    <div className="set-divider">
      <SettingSwitch
        label="D.P.G.K.モード"
        description="Dopamine・Pulse・Glitter・Kick。操作や再生中の音に合わせて光が動きます。"
        enabled={preferences.enabled}
        onChange={(enabled) => saveDopagaki({ ...preferences, enabled })}
      />
      {preferences.enabled && (
        <DopagakiSlider />
      )}
    </div>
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
