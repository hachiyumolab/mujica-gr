import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { getVersion } from "@tauri-apps/api/app";
import "./Settings.css";
import { saveDopagaki, useDopagaki } from "../Dopagaki";
import { DopagakiSlider } from "../DopagakiSlider";
import { THEMES, THEME_CHOICES, type Theme, type ThemeAppearance, type ThemePref, type ThemeTone } from "../themes";
import { CheckIcon, ChevronRightIcon, PlayIcon } from "../icons";
import { MIX_MODES, mixModeOf, withMixMode, type PlaybackPreferences } from "../player/playbackPreferences";
import { QiDriveBrowser } from "./QiDriveBrowser";
import { ImportJobs } from "./ImportJobs";
import { DeviceSync } from "./DeviceSync";
import { checkHealth } from "../qiDrive/client";
import { DataSettings } from "./DataSettings";
import { loadBaseUrl, saveBaseUrl } from "../qiDrive/settings";
import { diagnosticsText } from "../qiDrive/diagnostics";
import { applyZoom, loadZoom, saveZoom, stepZoom, ZOOM_DEFAULT, ZOOM_MAX, ZOOM_MIN } from "../zoom";

const APPEARANCES: { key: ThemeAppearance; label: string }[] = [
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
  { key: "sync", label: "端末と同期" },
];

type Props = {
  tab: SettingsTab;
  onTab: (tab: SettingsTab) => void;
  themePref: ThemePref;
  themeTone: ThemeTone;
  onChooseTheme: (pref: ThemePref) => void;
  artworkBackground: boolean;
  onChooseArtworkBackground: (enabled: boolean) => void;
  playbackPreferences: PlaybackPreferences;
  onChoosePlaybackPreferences: (next: PlaybackPreferences) => void;
  health: "checking" | "ok" | "ng" | null; // サーバーにつながるか（接続先が無ければ null）
  onBaseUrl: (value: string) => void;
  onJobStarted: () => void; // 取り込みを始めたとき（サイドバーの進み具合をすぐ出すため）
  headSlot: HTMLElement | null; // ページ名とタブを置く場所（スクロールする本文の外）
};

export function Settings({
  tab, onTab, themePref, themeTone, onChooseTheme, artworkBackground, onChooseArtworkBackground,
  playbackPreferences, onChoosePlaybackPreferences, health, onJobStarted, onBaseUrl, headSlot,
}: Props) {
  const id = useId();
  const [focusedTab, setFocusedTab] = useState<SettingsTab | null>(null);
  const tabList = useRef<HTMLDivElement>(null);

  // 画面履歴やウィンドウの幅が変わっても、選択中のタブが見える位置まで横に寄せる。
  useLayoutEffect(() => {
    const list = tabList.current;
    if (!list) return;
    const revealSelected = () => {
      const selected = list.querySelector<HTMLButtonElement>('[aria-selected="true"]');
      const focused = document.activeElement;
      if (!selected || (focused !== selected && list.contains(focused))) return;
      const viewport = list.getBoundingClientRect();
      const bounds = selected.getBoundingClientRect();
      if (bounds.left < viewport.left) list.scrollLeft += bounds.left - viewport.left;
      else if (bounds.right > viewport.right) list.scrollLeft += bounds.right - viewport.right;
    };
    revealSelected();
    const observer = new ResizeObserver(revealSelected);
    observer.observe(list);
    return () => observer.disconnect();
  }, [tab, headSlot]);

  function openTab(next: SettingsTab) {
    document.getElementById(`${id}-tab-${next}`)?.focus({ preventScroll: true });
    onTab(next);
  }

  function moveTabFocus(event: KeyboardEvent<HTMLDivElement>) {
    const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    const index = tabs.findIndex((button) => button === event.target);
    if (index < 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    // スペースをプレーヤーまで渡さず、いまフォーカスのあるタブを開く。
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (!event.repeat) tabs[index].click();
      return;
    }
    let next: number;
    switch (event.key) {
      case "ArrowLeft": next = (index + tabs.length - 1) % tabs.length; break;
      case "ArrowRight": next = (index + 1) % tabs.length; break;
      case "Home": next = 0; break;
      case "End": next = tabs.length - 1; break;
      default: return;
    }
    event.preventDefault();
    tabs[next].focus();
  }

  const panels = {
    general: <GeneralSettings health={health} onBaseUrl={onBaseUrl} />,
    display: (
      <DisplaySettings
        themePref={themePref} themeTone={themeTone} onChooseTheme={onChooseTheme}
        artworkBackground={artworkBackground} onChooseArtworkBackground={onChooseArtworkBackground}
      />
    ),
    playback: (
      <div className="set-pref-list">
        <MixModeChoice preferences={playbackPreferences} onChoose={onChoosePlaybackPreferences} />
        <SettingSwitch
          label="音量ノーマライズ"
          description="音量を計測できた曲の再生音量を調整し、曲ごとの差を抑えます。"
          enabled={playbackPreferences.normalize}
          onChange={(normalize) => onChoosePlaybackPreferences({ ...playbackPreferences, normalize })}
        />
      </div>
    ),
    data: <DataSettings />,
    add: <QiDriveBrowser onOpenSettings={() => openTab("general")} onOpenJobs={() => openTab("jobs")} onJobStarted={onJobStarted} />,
    jobs: <ImportJobs onOpenSettings={() => openTab("general")} onOpenQiDrive={() => openTab("add")} />,
    sync: <DeviceSync baseUrl={loadBaseUrl()} onOpenSettings={() => openTab("general")} />,
  };

  // ページ名とタブは、スクロールする本文の外（上部のバーのすぐ下）に描く。本文の中に貼り付けて（sticky）止めると、
  // タブの上に余白ぶんのすき間ができて、下を通る中身が見え、タブの下にも中身を隠すための四角い帯が要っていた（一覧のページと同じ直し方）
  const head = (
    <div className="settings-head">
      <div className="settings-wrap">
        <h1 className="page-title">設定</h1>
        <div
          ref={tabList}
          className="set-tabs settings-tabs"
          role="tablist"
          aria-label="設定の種類"
          onKeyDown={moveTabFocus}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setFocusedTab(null);
          }}
        >
          {TABS.map(({ key, label }) => (
            <button
              key={key}
              id={`${id}-tab-${key}`}
              type="button"
              role="tab"
              aria-selected={tab === key}
              aria-controls={`${id}-panel-${key}`}
              tabIndex={(focusedTab ?? tab) === key ? 0 : -1}
              className="set-tab"
              onFocus={() => setFocusedTab(key)}
              onClick={() => onTab(key)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );

  return (
    <div className="settings-wrap">
      {headSlot ? createPortal(head, headSlot) : head}
      {TABS.map(({ key }) => (
        <div
          key={key}
          id={`${id}-panel-${key}`}
          role="tabpanel"
          aria-labelledby={`${id}-tab-${key}`}
          className="set-panel"
          tabIndex={0}
          hidden={tab !== key}
        >
          {tab === key && panels[key]}
        </div>
      ))}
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
    <label className="set-pref-row set-switch">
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

function SettingChoices<T extends string>({ label, items, value, onChange, dopa }: {
  label: string;
  items: { key: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  dopa?: string; // ドパガキモードで、専用の光り方にするときの印（選択肢の値は data-mix に入る）
}) {
  const name = useId();
  return (
    <div className="set-choices" role="group" aria-label={label}>
      {items.map(({ key, label }) => (
        <label key={key} data-dopa={dopa} data-mix={dopa ? key : undefined}>
          <input type="radio" name={name} value={key} checked={value === key} onChange={() => onChange(key)} />
          <span>{label}</span>
        </label>
      ))}
    </div>
  );
}

const THEME_DESCRIPTIONS: Record<Theme, string> = {
  standard: "すっきりした配色に、青のアクセント。",
  nebula: "星雲を思わせる藍と紫に、水色とピンクの光。",
  latte: "エスプレッソの茶色と、ミルクのクリーム色。",
  terminal: "端末画面を思わせる緑と、タイプ文字。",
  ocean: "ライトは青緑の浅瀬。ダークは夜光虫が光る深い海。",
  forest: "苔の緑と木の幹の茶色に、木漏れ日の金色。",
};

function ThemePreview({ theme, tone }: { theme: Theme; tone: ThemeTone }) {
  return (
    <span className="set-theme-preview" data-theme-preview="" data-theme={theme} data-tone={tone} aria-hidden="true">
      <span className="set-theme-preview-sidebar" />
      <span className="set-theme-preview-content">
        <span className="set-theme-preview-lines" />
        <span className="set-theme-preview-play"><PlayIcon /></span>
      </span>
    </span>
  );
}

// 「表示」のタブ：テーマ・表示の大きさ・ジャケット色の背景
function DisplaySettings({
  themePref,
  themeTone,
  onChooseTheme,
  artworkBackground,
  onChooseArtworkBackground,
}: Pick<Props, "themePref" | "themeTone" | "onChooseTheme" | "artworkBackground" | "onChooseArtworkBackground">) {
  const [zoom, setZoom] = useState(loadZoom()); // 表示の大きさ（1 が 100%）
  const themeRadioName = useId();
  const themeListId = useId();
  const [themesOpen, setThemesOpen] = useState(false);

  // 表示の大きさを変える（保存して、アプリに反映する）
  function changeZoom(next: number) {
    setZoom(next);
    saveZoom(next);
    void applyZoom(next);
  }

  return (
    <div className="set-stack">
      <section className="set-section">
        <h2>アプリの外観</h2>
        <div className="set-themes">
          <button type="button" className="set-theme-card set-theme-trigger"
            aria-expanded={themesOpen} aria-controls={themeListId} onClick={() => setThemesOpen((open) => !open)}>
            <ThemePreview theme={themePref.theme} tone={themeTone} />
            <span className="set-switch-copy">
              <span className="set-note">テーマ</span>
              <span className="set-label">{THEMES[themePref.theme]}</span>
            </span>
            <ChevronRightIcon className="set-theme-chevron" aria-hidden="true" />
          </button>
          <fieldset className="set-theme-list" id={themeListId} hidden={!themesOpen} aria-label="テーマ">
            {THEME_CHOICES.map((key) => (
              <label className="set-theme" key={key}>
                <input type="radio" name={themeRadioName} value={key} checked={themePref.theme === key}
                  onChange={() => onChooseTheme({ ...themePref, theme: key })} />
                <span className="set-theme-card">
                  <ThemePreview theme={key} tone={themeTone} />
                  <span className="set-switch-copy">
                    <span className="set-label">{THEMES[key]}</span>
                    <span className="set-note">{THEME_DESCRIPTIONS[key]}</span>
                  </span>
                  {themePref.theme === key && (
                    <span className="set-theme-status" aria-hidden="true">
                      <CheckIcon className="set-theme-check" />適用中
                    </span>
                  )}
                </span>
              </label>
            ))}
          </fieldset>
        </div>
        <div className="set-pref-list">
          <div className="set-pref-row">
            <span className="set-label">明るさ</span>
            <SettingChoices label="明るさ" items={APPEARANCES} value={themePref.appearance}
              onChange={(appearance) => onChooseTheme({ ...themePref, appearance })} />
          </div>
          <div className="set-pref-row">
            <span className="set-label">表示の大きさ</span>
            <div className="set-zoom" role="group" aria-label="表示の大きさ">
              <div className="set-stepper">
                <button type="button" className="btn" aria-label="表示を小さく" disabled={zoom <= ZOOM_MIN} onClick={() => changeZoom(stepZoom(zoom, -1))}>
                  −
                </button>
                <output>{Math.round(zoom * 100)}%</output>
                <button type="button" className="btn" aria-label="表示を大きく" disabled={zoom >= ZOOM_MAX} onClick={() => changeZoom(stepZoom(zoom, 1))}>
                  ＋
                </button>
              </div>
              <button type="button" className="link" disabled={zoom === ZOOM_DEFAULT} onClick={() => changeZoom(ZOOM_DEFAULT)}>
                元に戻す
              </button>
            </div>
          </div>
        </div>
      </section>
      <section className="set-section">
        <h2>プレーヤー</h2>
        <div className="set-pref-list">
          <SettingSwitch
            label="ジャケット色の背景"
            description="再生中のジャケットの色を、プレーヤー全体に淡く重ねます。"
            enabled={artworkBackground}
            onChange={onChooseArtworkBackground}
          />
        </div>
      </section>
      <section className="set-section">
        <h2>画面の演出</h2>
        <div className="set-pref-list">
          <DopagakiSettings />
        </div>
      </section>
    </div>
  );
}

// 曲のつなぎ方（オフ／AutoMix／Dpgk-Remix）。左に選んだつなぎ方の説明、右に 3 つから選ぶボタン。再生キューの上からも変えられる
function MixModeChoice({ preferences, onChoose }: { preferences: PlaybackPreferences; onChoose: (next: PlaybackPreferences) => void }) {
  const mode = mixModeOf(preferences);
  const chosen = MIX_MODES.find((m) => m.value === mode);
  return (
    <div className="set-pref-row set-mix">
      <span className="set-switch-copy">
        <span className="set-label">曲のつなぎ方</span>
        <span className="set-switch-description">{chosen?.description} 再生キューからも切り替えられます。</span>
      </span>
      <SettingChoices label="曲のつなぎ方" items={MIX_MODES.map(({ value, label }) => ({ key: value, label }))} value={mode}
        onChange={(next) => onChoose(withMixMode(preferences, next))} dopa="automix" />
    </div>
  );
}

function DopagakiSettings() {
  const preferences = useDopagaki();
  return (
    <>
      <SettingSwitch
        label="D.P.G.K.モード"
        description="Dopamine・Pulse・Glitter・Kick。操作や再生中の音に合わせて光が動きます。"
        enabled={preferences.enabled}
        onChange={(enabled) => saveDopagaki({ ...preferences, enabled })}
      />
      {preferences.enabled && (
        <DopagakiSlider />
      )}
    </>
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
    <div className="set-stack">
      <section className="set-section">
        <div className="set-section-heading">
          <h2>サーバー接続</h2>
          <span className="set-connection" role="status">
            <span className={`conn-dot ${health ?? "checking"}`} aria-hidden="true" />
            {!saved ? "未設定" : health === "ng" ? "接続できません" : health === "ok" ? "接続済み" : "接続を確認中"}
          </span>
        </div>
        <p className="set-note">
          {saved
            ? "サーバー上のライブラリや Qi Drive を開くときに使います。"
            : "サーバーなしでも、この端末に取り込んだ曲を聴けます。"}
        </p>

        <form
          className="set-form"
          onSubmit={(e) => {
            e.preventDefault();
            void connectAndSave();
          }}
        >
          <label className="set-label" htmlFor="settings-base-url">
            サーバーの URL
          </label>
          <div className="set-row">
            <input
              id="settings-base-url"
              className="set-input"
              value={draft}
              placeholder="http://100.x.y.z:3920"
              inputMode="url"
              spellCheck={false}
              autoComplete="off"
              autoCapitalize="none"
              disabled={busy}
              onChange={(e) => setDraft(e.target.value)}
            />
            <button type="submit" className="btn primary" disabled={busy || !draft.trim() || draft.trim() === saved}>
              {busy ? "確認中…" : "接続を確認して保存"}
            </button>
          </div>
          {saved && draft.trim() !== saved && (
            <p className="set-note set-saved-url">保存済みの URL <code>{saved}</code></p>
          )}
          {message && (
            <p className={message.ok ? "set-msg ok" : "set-msg ng"} role="status">
              {message.text}
            </p>
          )}
        </form>

        {saved && (
          <button type="button" className="link set-forget" disabled={busy} onClick={forget}>
            接続先を消す
          </button>
        )}
      </section>

      <details className="set-shortcuts">
        <summary>キーボード操作</summary>
        <p className="set-note">文字を入力している欄の外で使えます。Windows では ⌘ の代わりに Ctrl を使います。</p>
        <dl className="set-keys">
          {SHORTCUTS.map((k) => (
            <div key={k.label} className="set-key-row">
              <dt>{k.label}</dt>
              <dd>
                {k.keys.map((key) => (
                  <kbd key={key}>{key}</kbd>
                ))}
              </dd>
            </div>
          ))}
        </dl>
      </details>

      <footer className="set-about">
        <div>
          <span className="set-label">Mujic@ GR</span>
          <span className="set-note">{version ? `バージョン ${version}` : "ブラウザで表示中"}</span>
        </div>
        <div>
          <button type="button" className="link" onClick={() => void copyDiagnostics()}>
            診断情報をコピー
          </button>
          {copied && <span className="set-msg" role="status">{copied}</span>}
        </div>
      </footer>
    </div>
  );
}
