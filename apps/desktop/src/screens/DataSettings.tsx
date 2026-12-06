// 設定の「データ」：端末の容量と通信に関わる設定をまとめる。
//   ・ダウンロード品質（F25）：端末に保存するときの品質。ストリーミング再生は、いつも元の音質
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
import { ConfirmDialog } from "./ConfirmDialog";
import { ChoiceSelect } from "./ChoiceSelect";
import { BackupSettings } from "./BackupSettings";
import { resetListeningHistory } from "../listening/listeningStore";

const QUALITIES: DownloadQuality[] = ["original", "standard", "saver"];
const CAP_OPTIONS = SMART_CAPS_GB.map((gb) => ({ id: String(gb), label: `${gb} GB` }));

// ライブラリの画面に、保存した曲の一覧を読み直してもらう
const announceChanged = () => window.dispatchEvent(new Event("mujica:offline-changed"));

export function DataSettings() {
  const prefs = useDownloadPreferences();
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
      setMessage(`消せませんでした：${String(e)}`);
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
      setHistoryMessage("この端末の再生履歴をリセットしました。");
    } catch {
      setHistoryMessage("再生履歴をリセットできませんでした。もう一度お試しください。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="set-stack">
      <section className="set-section">
        <h2 id={`${id}-quality`}>ダウンロード品質</h2>
        <p className="set-note">端末への保存に適用します。ストリーミングでは元の音質で再生します。</p>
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
              <span className="set-note">100 曲で約 {sizeText(estimateBytesPerSong(q) * 100)}</span>
            </label>
          ))}
        </div>
        {otherQuality.length > 0 && (
          <div className="set-row">
            <span className="set-note">保存済みの {otherQuality.length} 曲は、ほかの品質で保存されています。</span>
            <button type="button" className="btn" disabled={busy} onClick={() => setConfirm("redownload")}>
              この品質で入れ直す…
            </button>
          </div>
        )}
      </section>

      <section className="set-pref-list" aria-label="スマートダウンロード">
        <label className="set-pref-row set-switch">
          <span className="set-switch-copy">
            <span className="set-label" id={`${id}-smart`}>スマートダウンロード</span>
            <span className="set-switch-description" id={`${id}-smart-description`}>
              再生中の曲の続きを 3 曲先まで保存し、30 日聴いていない自動の保存は消します。自分で保存した曲は消しません。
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
              className="set-pref-row" labelClassName="set-label" label="容量の上限"
              value={String(prefs.smartCapGb)} options={CAP_OPTIONS}
              onChange={(value) => {
                const cap = SMART_CAPS_GB.find((gb) => String(gb) === value);
                if (cap !== undefined) setDownloadPreferences({ ...prefs, smartCapGb: cap });
              }}
            />
            {entries && (
              <div className="set-pref-row">
                <div className="set-switch-copy">
                  <span className="set-label">自動で保存した曲</span>
                  <span className="set-note">{smart.length} 曲 · {sizeText(total(smart))}</span>
                </div>
                {smart.length > 0 && (
                  <button type="button" className="link" disabled={busy} onClick={() => setConfirm("clear-smart")}>すべて消す…</button>
                )}
              </div>
            )}
          </>
        )}
      </section>

      <section className="set-section">
        <div className="set-section-heading">
          <h2>端末に保存した曲</h2>
          {entries && entries.length > 0 && (
            <button type="button" className="link" disabled={busy} onClick={() => setConfirm("clear-all")}>すべて消す…</button>
          )}
        </div>
        <p className="set-note">
          {entries === null ? "保存した曲の件数と容量はアプリで確認できます。" : `${entries.length} 曲 · ${sizeText(total(entries))}`}
        </p>
        {message && <p className="set-msg" role="status">{message}</p>}
      </section>

      <BackupSettings />

      <section className="set-section">
        <div className="set-section-heading">
          <h2>再生履歴</h2>
          <button type="button" className="link" disabled={busy} onClick={() => setConfirm("reset-history")}>
            再生履歴をリセット…
          </button>
        </div>
        <p className="set-note">この端末に記録された、すべての接続先の再生履歴を消去します。</p>
        {historyMessage && <p className="set-msg" role="status">{historyMessage}</p>}
      </section>

      {confirm === "reset-history" && (
        <ConfirmDialog
          title="この端末の再生履歴をリセットしますか？"
          message="すべての接続先の再生履歴、再生回数、最近聴いた曲が消去されます。プレイリストや過去の選曲は残ります。"
          confirmLabel="リセット"
          onConfirm={() => void resetHistory()}
          onCancel={() => setConfirm(null)}
        />
      )}

      {confirm === "redownload" && (
        <ConfirmDialog
          tone="primary"
          title={`保存済みの ${otherQuality.length} 曲を、${QUALITY_LABELS[prefs.quality]}で入れ直しますか？`}
          message={`いまの大きさ ${sizeText(total(otherQuality))} → 約 ${sizeText(estimateBytesPerSong(prefs.quality) * otherQuality.length)}。入れ直すあいだも、今の保存で聴けます。進み具合は、ライブラリの画面の右下に出ます。`}
          confirmLabel="入れ直す"
          onConfirm={() => {
            setConfirm(null);
            window.dispatchEvent(new Event("mujica:redownload"));
          }}
          onCancel={() => setConfirm(null)}
        />
      )}
      {confirm === "clear-smart" && (
        <ConfirmDialog
          title={`自動で保存した ${smart.length} 曲を、この端末から消しますか？`}
          message="自分で保存した曲は消えません。曲はライブラリに残り、また聴くときはサーバーから流れます。"
          confirmLabel="消す"
          onConfirm={() => void remove(smart, `自動で保存した ${smart.length} 曲を消しました。`)}
          onCancel={() => setConfirm(null)}
        />
      )}
      {confirm === "clear-all" && entries && (
        <ConfirmDialog
          title={`端末に保存した ${entries.length} 曲を、すべて消しますか？`}
          message="曲はライブラリに残り、Qi Drive のファイルも消えません。また聴くときはサーバーから流れます。"
          confirmLabel="すべて消す"
          onConfirm={() => void remove(entries, `${entries.length} 曲の保存を消しました。`)}
          onCancel={() => setConfirm(null)}
        />
      )}
    </div>
  );
}
