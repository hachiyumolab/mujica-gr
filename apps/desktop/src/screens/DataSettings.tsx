// 設定の「データ」：端末の容量と通信に関わる設定をまとめる。
//   ・再生の音質：サーバーから流すときの品質
//   ・ダウンロード品質（F25）：端末に保存するときの品質
//   ・スマートダウンロード（F26）：続きの曲を先に保存し、聴かなくなった自動の保存を消す
//   ・端末に保存した曲：件数と大きさ、すべて消す
// 数字の根拠は docs/download-spec.md。
import { useEffect, useId, useState } from "react";
import { deleteOffline, offlineEntries, type OfflineEntry } from "../qiDrive/client";
import {
  QUALITY_LABELS,
  SMART_CAPS_GB,
  estimateBytesPerSong,
  setDownloadPreferences,
  sizeText,
  useDownloadPreferences,
  type DownloadQuality,
} from "../library/smartDownload";
import { setStreamQuality, useStreamQuality } from "../library/streamQuality";
import { ConfirmDialog } from "./ConfirmDialog";
import { ChoiceSelect } from "./ChoiceSelect";
import { BackupSettings } from "./BackupSettings";
import { ServerBackupSettings } from "./ServerBackupSettings";
import { resetListeningHistory } from "../listening/listeningStore";
import { t } from "../i18n";
import { describeError } from "../qiDrive/errors";
import { IS_PWA } from "../pwa";

const QUALITIES: DownloadQuality[] = ["original", "standard", "saver"];
const CAP_OPTIONS = SMART_CAPS_GB.map((gb) => ({ id: String(gb), label: `${gb} GB` }));

// ライブラリの画面に、保存した曲の一覧を読み直してもらう
const announceChanged = () => window.dispatchEvent(new Event("mujica:offline-changed"));

export function DataSettings() {
  const prefs = useDownloadPreferences();
  const stream = useStreamQuality();
  const [entries, setEntries] = useState<OfflineEntry[] | null>(null); // 保存した曲（読めない環境では null）
  const [confirm, setConfirm] = useState<"redownload" | "clear-smart" | "clear-all" | "reset-history" | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [historyMessage, setHistoryMessage] = useState<string | null>(null);
  const id = useId();

  async function reload() {
    setEntries(await offlineEntries().catch(() => null));
  }
  useEffect(() => {
    if (IS_PWA) return;
    void reload();
    // ライブラリの画面で保存・削除したら、ここも読み直す
    const changed = () => void reload();
    window.addEventListener("mujica:offline-changed", changed);
    return () => window.removeEventListener("mujica:offline-changed", changed);
  }, []);

  const total = (list: OfflineEntry[]) => list.reduce((sum, e) => sum + e.bytes, 0);
  const smart = entries?.filter((e) => e.origin === "smart") ?? [];
  // 「ほかの品質」は、頼んだ品質で見る（小さくならないので元の音質で保存した曲を、入れ直しの対象にし続けないように）
  const otherQuality = entries?.filter((e) => e.requested !== prefs.quality) ?? [];

  async function remove(list: OfflineEntry[], done: string) {
    setBusy(true);
    setMessage(null);
    try {
      for (const e of list) await deleteOffline(e.id);
      setMessage(done);
    } catch (e) {
      setMessage(t("lib.deleteFailed", { error: describeError(String(e)) }));
    } finally {
      setBusy(false);
      setConfirm(null);
      await reload();
      announceChanged();
    }
  }

  async function resetHistory() {
    setConfirm(null);
    setBusy(true);
    setHistoryMessage(null);
    try {
      await resetListeningHistory();
      setHistoryMessage(t("data.historyReset"));
    } catch {
      setHistoryMessage(t("data.historyResetFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="set-stack">
      <section className="set-section">
        <h2 id={`${id}-stream`}>{t("data.streamQuality")}</h2>
        <p className="set-note">{t("data.streamQualityNote")}</p>
        {stream !== "original" && <p className="set-note">{t("data.streamSaverNote")}</p>}
        <div className="set-pref-list" role="group" aria-labelledby={`${id}-stream`}>
          {QUALITIES.map((q) => (
            <label key={q} className="set-pref-row set-quality-option">
              <span className="set-quality-name">
                <input type="radio" name={`${id}-stream-choice`} checked={stream === q} onChange={() => setStreamQuality(q)} />
                <span className="set-label">{QUALITY_LABELS[q]}</span>
              </span>
              <span className="set-note">{t("data.per100", { size: sizeText(estimateBytesPerSong(q) * 100) })}</span>
            </label>
          ))}
        </div>
      </section>

      {!IS_PWA && <section className="set-section">
        <h2 id={`${id}-quality`}>{t("data.quality")}</h2>
        <p className="set-note">{t("data.qualityNote")}</p>
        <div className="set-pref-list" role="group" aria-labelledby={`${id}-quality`}>
          {QUALITIES.map((q) => (
            <label key={q} className="set-pref-row set-quality-option">
              <span className="set-quality-name">
                <input
                  type="radio"
                  name={`${id}-quality-choice`}
                  checked={prefs.quality === q}
                  onChange={() => setDownloadPreferences({ ...prefs, quality: q })}
                />
                <span className="set-label">{QUALITY_LABELS[q]}</span>
              </span>
              <span className="set-note">{t("data.per100", { size: sizeText(estimateBytesPerSong(q) * 100) })}</span>
            </label>
          ))}
        </div>
        {otherQuality.length > 0 && (
          <div className="set-row">
            <span className="set-note">{t("data.otherQuality", { count: otherQuality.length })}</span>
            <button type="button" className="btn" disabled={busy} onClick={() => setConfirm("redownload")}>
              {t("data.redo")}
            </button>
          </div>
        )}
      </section>}

      {!IS_PWA && <section className="set-pref-list" aria-label={t("data.smartGroup")}>
        <label className="set-pref-row set-switch">
          <span className="set-switch-copy">
            <span className="set-label" id={`${id}-smart`}>{t("data.smartGroup")}</span>
            <span className="set-switch-description" id={`${id}-smart-description`}>
              {t("data.smartDesc")}
            </span>
          </span>
          <span className="set-switch-control">
            <input type="checkbox" role="switch" checked={prefs.smart}
              aria-labelledby={`${id}-smart`} aria-describedby={`${id}-smart-description`}
              onChange={(e) => setDownloadPreferences({ ...prefs, smart: e.currentTarget.checked })} />
            <span aria-hidden="true" className="set-switch-track" />
          </span>
        </label>
        {prefs.smart && (
          <>
            <ChoiceSelect
              className="set-pref-row" labelClassName="set-label" label={t("data.cap")}
              value={String(prefs.smartCapGb)} options={CAP_OPTIONS}
              onChange={(value) => {
                const cap = SMART_CAPS_GB.find((gb) => String(gb) === value);
                if (cap !== undefined) setDownloadPreferences({ ...prefs, smartCapGb: cap });
              }}
            />
            {entries && (
              <div className="set-pref-row">
                <div className="set-switch-copy">
                  <span className="set-label">{t("data.autoSaved")}</span>
                  <span className="set-note">{t("data.countSize", { count: smart.length, size: sizeText(total(smart)) })}</span>
                </div>
                {smart.length > 0 && (
                  <button type="button" className="link" disabled={busy} onClick={() => setConfirm("clear-smart")}>{t("data.clearAll")}</button>
                )}
              </div>
            )}
          </>
        )}
      </section>}

      {!IS_PWA && <section className="set-section">
        <div className="set-section-heading">
          <h2>{t("data.savedHeading")}</h2>
          {entries && entries.length > 0 && (
            <button type="button" className="link" disabled={busy} onClick={() => setConfirm("clear-all")}>{t("data.clearAll")}</button>
          )}
        </div>
        <p className="set-note">
          {entries === null ? t("data.savedUnknown") : t("data.countSize", { count: entries.length, size: sizeText(total(entries)) })}
        </p>
        {message && <p className="set-msg" role="status">{message}</p>}
      </section>}

      {!IS_PWA && <BackupSettings />}
      <ServerBackupSettings />

      <section className="set-section">
        <div className="set-section-heading">
          <h2>{t("data.history")}</h2>
          <button type="button" className="link" disabled={busy} onClick={() => setConfirm("reset-history")}>
            {t("data.historyResetBtn")}
          </button>
        </div>
        <p className="set-note">{t("data.historyNote")}</p>
        {historyMessage && <p className="set-msg" role="status">{historyMessage}</p>}
      </section>

      {confirm === "reset-history" && (
        <ConfirmDialog
          title={t("data.historyConfirmTitle")}
          message={t("data.historyConfirmMsg")}
          confirmLabel={t("data.reset")}
          onConfirm={() => void resetHistory()}
          onCancel={() => setConfirm(null)}
        />
      )}

      {confirm === "redownload" && (
        <ConfirmDialog
          tone="primary"
          title={t("data.redoTitle", { count: otherQuality.length, quality: QUALITY_LABELS[prefs.quality] })}
          message={t("data.redoMsg", { from: sizeText(total(otherQuality)), to: sizeText(estimateBytesPerSong(prefs.quality) * otherQuality.length) })}
          confirmLabel={t("data.redoConfirm")}
          onConfirm={() => {
            setConfirm(null);
            window.dispatchEvent(new Event("mujica:redownload"));
          }}
          onCancel={() => setConfirm(null)}
        />
      )}
      {confirm === "clear-smart" && (
        <ConfirmDialog
          title={t("data.clearSmartTitle", { count: smart.length })}
          message={t("data.clearSmartMsg")}
          confirmLabel={t("data.clearConfirm")}
          onConfirm={() => void remove(smart, t("data.clearSmartDone", { count: smart.length }))}
          onCancel={() => setConfirm(null)}
        />
      )}
      {confirm === "clear-all" && entries && (
        <ConfirmDialog
          title={t("data.clearAllTitle", { count: entries.length })}
          message={t("data.clearAllMsg")}
          confirmLabel={t("data.clearAllConfirm")}
          onConfirm={() => void remove(entries, t("data.clearAllDone", { count: entries.length }))}
          onCancel={() => setConfirm(null)}
        />
      )}
    </div>
  );
}
