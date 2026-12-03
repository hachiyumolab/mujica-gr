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

const QUALITIES: DownloadQuality[] = ["original", "standard", "saver"];

// ライブラリの画面に、保存した曲の一覧を読み直してもらう
const announceChanged = () => window.dispatchEvent(new Event("mujica:offline-changed"));

export function DataSettings() {
  const prefs = useDownloadPreferences();
  const [entries, setEntries] = useState<OfflineEntry[] | null>(null); // 保存した曲（読めない環境では null）
  const [confirm, setConfirm] = useState<"redownload" | "clear-smart" | "clear-all" | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const switchId = useId();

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

  return (
    <section className="screen settings" aria-label="データの設定">
      {/* ===== ダウンロード品質 ===== */}
      <div className="card set-card">
        <div className="set-head">
          <h2>ダウンロード品質</h2>
          <p>端末に保存するときの品質です。ストリーミング再生は、いつも元の音質です。</p>
        </div>
        <div className="set-quality" role="radiogroup" aria-label="ダウンロード品質">
          {QUALITIES.map((q) => (
            <button
              key={q}
              type="button"
              role="radio"
              aria-checked={prefs.quality === q}
              className={prefs.quality === q ? "set-quality-option on" : "set-quality-option"}
              onClick={() => setDownloadPreferences({ ...prefs, quality: q })}
            >
              <span className="set-quality-name">{QUALITY_LABELS[q]}</span>
              <span className="set-quality-size">100 曲で約 {sizeText(estimateBytesPerSong(q) * 100)}</span>
            </button>
          ))}
        </div>
        {otherQuality.length > 0 && (
          <div className="set-foot">
            <span className="set-note">保存済みの {otherQuality.length} 曲は、ほかの品質で保存されています。</span>
            <button type="button" className="btn" disabled={busy} onClick={() => setConfirm("redownload")}>
              この品質で入れ直す…
            </button>
          </div>
        )}
      </div>

      {/* ===== スマートダウンロード ===== */}
      <div className="card set-card">
        <label className="set-switch">
          <span className="set-switch-copy">
            <span className="set-label" id={switchId}>スマートダウンロード</span>
            <span className="set-switch-description">
              再生中の曲の続きを 3 曲先まで保存し、30 日聴いていない自動の保存は消します。自分で保存した曲は消しません。
            </span>
          </span>
          <span className="set-switch-control">
            <input type="checkbox" role="switch" checked={prefs.smart} aria-labelledby={switchId}
              onChange={(e) => setDownloadPreferences({ ...prefs, smart: e.currentTarget.checked })} />
            <span aria-hidden="true" className="set-switch-track" />
          </span>
        </label>
        {prefs.smart && (
          <div className="set-divider set-smart">
            <div className="set-row-inline">
              <span className="set-label">容量の上限</span>
              <div className="seg" role="radiogroup" aria-label="自動で保存する容量の上限">
                {SMART_CAPS_GB.map((gb) => (
                  <button key={gb} type="button" role="radio" aria-checked={prefs.smartCapGb === gb}
                    className={prefs.smartCapGb === gb ? "on" : ""}
                    onClick={() => setDownloadPreferences({ ...prefs, smartCapGb: gb })}>
                    {gb} GB
                  </button>
                ))}
              </div>
            </div>
            {entries && (
              <div className="set-row-inline">
                <span className="set-label">自動で保存した曲</span>
                <span className="set-usage">{smart.length} 曲・{sizeText(total(smart))}／上限 {prefs.smartCapGb} GB</span>
                {smart.length > 0 && (
                  <button type="button" className="link" disabled={busy} onClick={() => setConfirm("clear-smart")}>すべて消す…</button>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* ===== 端末に保存した曲 ===== */}
      <div className="card set-card">
        <div className="set-head">
          <h2>端末に保存した曲</h2>
          <p>消しても、Mujica の曲や Qi Drive のファイルは消えません。</p>
        </div>
        <div className="set-status">
          <span>
            {entries === null ? "この環境では確認できません（アプリで開くと分かります）" : `${entries.length} 曲・${sizeText(total(entries))}`}
          </span>
          {entries && entries.length > 0 && (
            <button type="button" className="link" disabled={busy} onClick={() => setConfirm("clear-all")}>すべて消す…</button>
          )}
        </div>
        {message && <p className="set-msg" role="status">{message}</p>}
      </div>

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
    </section>
  );
}
