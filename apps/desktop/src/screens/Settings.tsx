import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { getVersion } from "@tauri-apps/api/app";
import "./Settings.css";
import { saveDopagaki, useDopagaki } from "../Dopagaki";
import { DopagakiSlider } from "../DopagakiSlider";
import { THEME_CHOICES, type Theme, type ThemeAppearance, type ThemePref, type ThemeTone } from "../themes";
import { CheckIcon, ChevronRightIcon, PlayIcon } from "../icons";
import { MIX_MODES, mixModeDescription, mixModeLabel, mixModeOf, withMixMode, type PlaybackPreferences } from "../player/playbackPreferences";
import { LANGUAGES, resolveLocale, setLanguagePreference, t, useI18n, type LanguagePreference } from "../i18n";
import type { MessageKey } from "../i18n/messages";
import { ChoiceSelect } from "./ChoiceSelect";
import { QiDriveBrowser } from "./QiDriveBrowser";
import { ImportJobs } from "./ImportJobs";
import { DeviceSync } from "./DeviceSync";
import { checkHealth, type ImportJob } from "../qiDrive/client";
import { DataSettings } from "./DataSettings";
import { UpdateSettings } from "./UpdateSettings";
import { loadBaseUrl, saveBaseUrl } from "../qiDrive/settings";
import { diagnosticsText } from "../qiDrive/diagnostics";
import { applyZoom, loadZoom, saveZoom, stepZoom, ZOOM_DEFAULT, ZOOM_MAX, ZOOM_MIN } from "../zoom";
import { describeError } from "../qiDrive/errors";
import { IS_PWA } from "../pwa";
import { TOUCH } from "./useLongPress";
import { commandKey, IS_MAC } from "../keyboard";
import { OverlayScrollbar } from "../OverlayScrollbar";

// 文言は訳の表のキーで持ち、描くときに今の言語にする
const APPEARANCES: { key: ThemeAppearance; label: MessageKey }[] = [
  { key: "system", label: "settings.brightness.system" },
  { key: "light", label: "settings.brightness.light" },
  { key: "dark", label: "settings.brightness.dark" },
];

// キーボード操作の一覧（PlayerContext・Library・TrackMenu で受け付けているもの）
// キーの名前のうち、言葉のもの（スペース・ダブルクリックなど）は訳の表のキーで持つ。記号はそのまま
const SHORTCUTS: { keys: (string | { word: MessageKey })[]; label: MessageKey }[] = [
  { keys: [{ word: "key.space" }], label: "shortcut.playPause" },
  { keys: ["←", "→"], label: "shortcut.seek" },
  { keys: [commandKey("←"), commandKey("→")], label: "shortcut.prevNext" },
  { keys: ["/", commandKey("F")], label: "shortcut.search" },
  { keys: IS_MAC ? ["⌘[", "⌘]"] : ["Alt+←", "Alt+→"], label: "shortcut.history" },
  { keys: [{ word: "key.doubleClick" }, "Enter"], label: "shortcut.play" },
  { keys: [commandKey("A")], label: "shortcut.selectAll" },
  { keys: [{ word: "key.cmdClick" }], label: "shortcut.toggleSelect" },
  { keys: [{ word: "key.shiftClick" }], label: "shortcut.rangeSelect" },
  { keys: ["L"], label: "personal.current" },
  { keys: ["S"], label: "personal.favorites" },
  { keys: ["P"], label: "now.addToPlaylist" },
  { keys: ["N"], label: "player.openNow" },
  { keys: ["R"], label: "player.repeat" },
  { keys: ["M"], label: "player.mute" },
  { keys: ["Esc"], label: "shortcut.escape" },
  { keys: IS_MAC ? ["Delete", "⌘⌫"] : ["Delete"], label: "lib.removeFromPlaylist" },
  { keys: [IS_MAC ? "⌘⌫" : "Delete"], label: "shortcut.deletePlaylist" },
  { keys: ["F11"], label: "shortcut.fullscreen" },
  { keys: [commandKey("+"), commandKey("−"), commandKey("0")], label: "shortcut.zoom" },
];

// 設定のタブ
export type SettingsTab = "general" | "display" | "playback" | "data" | "add" | "jobs" | "sync";

const TABS: SettingsTab[] = ["general", "display", "playback", "data", "add", "jobs"];
if (!IS_PWA) TABS.push("sync");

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
  onJobStarted: (job: ImportJob) => void; // 取り込みを始めたとき（サイドバーの進み具合をすぐ出すため）
  headSlot: HTMLElement | null; // ページ名とタブを置く場所（スクロールする本文の外）
};

export function Settings({
  tab, onTab, themePref, themeTone, onChooseTheme, artworkBackground, onChooseArtworkBackground,
  playbackPreferences, onChoosePlaybackPreferences, health, onJobStarted, onBaseUrl, headSlot,
}: Props) {
  useI18n(); // 言語が変わったら描き直す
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

  // Ctrl+Tab で次のタブ、Ctrl+Shift+Tab で前のタブ（macOS の ⌘Tab はアプリの切り替えなので、Mac も Ctrl）。
  // 設定画面のどこにフォーカスがあっても効く。ふつうのブラウザのタブで開いているときは、ブラウザが先に受け取る
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Tab" || !event.ctrlKey || event.metaKey || event.altKey) return;
      if (document.querySelector('[aria-modal="true"]')) return; // 小窓を開いている間は動かさない
      event.preventDefault();
      const next = TABS[(TABS.indexOf(tab) + (event.shiftKey ? TABS.length - 1 : 1)) % TABS.length];
      onTab(next);
      document.getElementById(`${id}-tab-${next}`)?.focus({ preventScroll: true });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [tab, onTab, id]);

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
          label={t("settings.normalize")}
          description={t("settings.normalize.description")}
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
        <h1 className="page-title">{t("settings.title")}</h1>
        <div
          ref={tabList}
          className="set-tabs settings-tabs"
          role="tablist"
          aria-label={t("settings.tabs")}
          onKeyDown={moveTabFocus}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setFocusedTab(null);
          }}
        >
          {TABS.map((key) => (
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
              {t(`settings.tab.${key}`)}
            </button>
          ))}
          <OverlayScrollbar axis="x" />
        </div>
      </div>
    </div>
  );

  return (
    <div className="settings-wrap">
      {headSlot ? createPortal(head, headSlot) : head}
      {TABS.map((key) => (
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
  dopa?: string; // D.P.G.K.モードで、専用の光り方にするときの印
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
  dopa?: string; // D.P.G.K.モードで、専用の光り方にするときの印（選択肢の値は data-mix に入る）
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
        <h2>{t("settings.appearance")}</h2>
        <div className="set-themes">
          <button type="button" className="set-theme-card set-theme-trigger"
            aria-expanded={themesOpen} aria-controls={themeListId} onClick={() => setThemesOpen((open) => !open)}>
            <ThemePreview theme={themePref.theme} tone={themeTone} />
            <span className="set-switch-copy">
              <span className="set-note">{t("settings.theme")}</span>
              <span className="set-label">{t(`theme.${themePref.theme}`)}</span>
            </span>
            <ChevronRightIcon className="set-theme-chevron" aria-hidden="true" />
          </button>
          <fieldset className="set-theme-list" id={themeListId} hidden={!themesOpen} aria-label={t("settings.theme")}>
            {THEME_CHOICES.map((key) => (
              <label className="set-theme" key={key}>
                <input type="radio" name={themeRadioName} value={key} checked={themePref.theme === key}
                  onChange={() => onChooseTheme({ ...themePref, theme: key })} />
                <span className="set-theme-card">
                  <ThemePreview theme={key} tone={themeTone} />
                  <span className="set-switch-copy">
                    <span className="set-label">{t(`theme.${key}`)}</span>
                    <span className="set-note">{t(`theme.${key}.description`)}</span>
                  </span>
                  {themePref.theme === key && (
                    <span className="set-theme-status" aria-hidden="true">
                      <CheckIcon className="set-theme-check" />{t("settings.themeActive")}
                    </span>
                  )}
                </span>
              </label>
            ))}
          </fieldset>
        </div>
        <div className="set-pref-list">
          <div className="set-pref-row">
            <span className="set-label">{t("settings.brightness")}</span>
            <SettingChoices label={t("settings.brightness")} items={APPEARANCES.map(({ key, label }) => ({ key, label: t(label) }))} value={themePref.appearance}
              onChange={(appearance) => onChooseTheme({ ...themePref, appearance })} />
          </div>
          {!IS_PWA && <div className="set-pref-row">
            <span className="set-label">{t("settings.zoom")}</span>
            <div className="set-zoom" role="group" aria-label={t("settings.zoom")}>
              <div className="set-stepper">
                <button type="button" className="btn" aria-label={t("settings.zoomOut")} disabled={zoom <= ZOOM_MIN} onClick={() => changeZoom(stepZoom(zoom, -1))}>
                  −
                </button>
                <output>{Math.round(zoom * 100)}%</output>
                <button type="button" className="btn" aria-label={t("settings.zoomIn")} disabled={zoom >= ZOOM_MAX} onClick={() => changeZoom(stepZoom(zoom, 1))}>
                  ＋
                </button>
              </div>
              <button type="button" className="link" disabled={zoom === ZOOM_DEFAULT} onClick={() => changeZoom(ZOOM_DEFAULT)}>
                {t("settings.zoomReset")}
              </button>
            </div>
          </div>}
        </div>
      </section>
      <section className="set-section">
        <h2>{t("settings.player")}</h2>
        <div className="set-pref-list">
          <SettingSwitch
            label={t("settings.artworkBackground")}
            description={t("settings.artworkBackground.description")}
            enabled={artworkBackground}
            onChange={onChooseArtworkBackground}
          />
        </div>
      </section>
      <section className="set-section">
        <h2>{t("settings.effects")}</h2>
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
  return (
    <div className="set-pref-row set-mix">
      <span className="set-switch-copy">
        <span className="set-label">{t("mix.label")}</span>
        <span className="set-switch-description">{mixModeDescription(mode)} {t("mix.fromQueue")}</span>
      </span>
      <SettingChoices label={t("mix.label")} items={MIX_MODES.map((value) => ({ key: value, label: mixModeLabel(value) }))} value={mode}
        onChange={(next) => onChoose(withMixMode(preferences, next))} dopa="automix" />
    </div>
  );
}

function DopagakiSettings() {
  const preferences = useDopagaki();
  return (
    <>
      <SettingSwitch
        label={t("dopa.mode")}
        description={t("settings.dopagaki.description")}
        enabled={preferences.enabled}
        onChange={(enabled) => saveDopagaki({ ...preferences, enabled })}
      />
      {preferences.enabled && (
        <DopagakiSlider />
      )}
    </>
  );
}

// 言語。初期値は「システムの言語」。言語の名前は、その言語自身の書き方で並べる（今の言語が読めない人でも、自分の言語を見つけられる）
function LanguageSettings() {
  const { preference } = useI18n();
  const systemName = LANGUAGES.find((l) => l.code === resolveLocale(navigator.languages ?? [navigator.language]))?.name ?? "English";
  const options: { id: LanguagePreference; label: string }[] = [
    { id: "system", label: t("settings.language.system", { name: systemName }) },
    ...LANGUAGES.map(({ code, name }) => ({ id: code as LanguagePreference, label: name })),
  ];
  return (
    <section className="set-section">
      <div className="set-pref-list">
        {/* データ設定と同じく、選択部品そのものを 1 行にする（見出しは部品が出す） */}
        <ChoiceSelect className="set-pref-row" labelClassName="set-label" label={t("settings.language")}
          options={options} value={preference} onChange={setLanguagePreference} />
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
    if (IS_PWA) return;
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
      setCopied(t("settings.diagnosticsCopied"));
    } catch {
      setCopied(t("settings.copyFailed"));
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
      setMessage({ ok: true, text: t("settings.server.ok") });
    } catch (e) {
      setMessage({ ok: false, text: t("settings.server.failed", { error: describeError(String(e)) }) });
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
    setMessage({ ok: true, text: t("settings.server.forgotten") });
  }

  return (
    <div className="set-stack">
      <LanguageSettings />
      <section className="set-section">
        <div className="set-section-heading">
          <h2>{t("settings.server")}</h2>
          <span className="set-connection" role="status">
            <span className={`conn-dot ${health ?? "checking"}`} aria-hidden="true" />
            {t(!saved ? "settings.server.unset" : health === "ng" ? "settings.server.unreachable" : health === "ok" ? "settings.server.connected" : "settings.server.checking")}
          </span>
        </div>
        <p className="set-note">
          {t(saved ? "settings.server.noteSaved" : "settings.server.noteNone")}
        </p>

        {!IS_PWA && <form
          className="set-form"
          onSubmit={(e) => {
            e.preventDefault();
            void connectAndSave();
          }}
        >
          <label className="set-label" htmlFor="settings-base-url">
            {t("settings.server.url")}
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
              {t(busy ? "settings.server.busy" : "settings.server.save")}
            </button>
          </div>
          {saved && draft.trim() !== saved && (
            <p className="set-note set-saved-url">{t("settings.server.savedUrl")} <code>{saved}</code></p>
          )}
          {message && (
            <p className={message.ok ? "set-msg ok" : "set-msg ng"} role="status">
              {message.text}
            </p>
          )}
        </form>}

        {!IS_PWA && saved && (
          <button type="button" className="link set-forget" disabled={busy} onClick={forget}>
            {t("settings.server.forget")}
          </button>
        )}
      </section>

      {!TOUCH && <details className="set-shortcuts">
        <summary>{t("settings.shortcuts")}</summary>
        <p className="set-note">{t("settings.shortcuts.note")}</p>
        <dl className="set-keys">
          {SHORTCUTS.filter(({ label }) => !IS_PWA || (label !== "shortcut.zoom" && label !== "shortcut.fullscreen")).map((k) => (
            <div key={k.label} className="set-key-row">
              <dt>{t(k.label)}</dt>
              <dd>
                {k.keys.map((key) => {
                  const text = typeof key === "string" ? key : t(key.word, { key: IS_MAC ? "⌘" : "Ctrl" });
                  return <kbd key={text}>{text}</kbd>;
                })}
              </dd>
            </div>
          ))}
        </dl>
      </details>}

      {!IS_PWA && version && <UpdateSettings version={version} />}

      <footer className="set-about">
        <div>
          <span className="set-label">Muj¡c@</span>
          <span className="set-note">{version ? t("settings.version", { version }) : t("settings.inBrowser")}</span>
        </div>
        <div>
          <button type="button" className="link" onClick={() => void copyDiagnostics()}>
            {t("settings.copyDiagnostics")}
          </button>
          {copied && <span className="set-msg" role="status">{copied}</span>}
        </div>
      </footer>
    </div>
  );
}
