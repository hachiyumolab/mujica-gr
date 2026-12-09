import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { createPortal } from "react-dom";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { downloadServerBackup, restoreServerBackup, type ServerRestoreReport } from "../qiDrive/client";
import { isEncryptedBackup, passphraseProblem } from "../deviceBackup/serverBackupCrypto";
import { readAutoState, readExportedAt, rememberExportedAt, runAutoServerBackup, type AutoState } from "../deviceBackup/serverBackupAuto";
import { useLibrary } from "../library/LibraryContext";
import { ConfirmDialog } from "./ConfirmDialog";
import { currentLocale, t } from "../i18n";

// 読み込めるバックアップの大きさの上限（サーバーの受け付ける上限と同じ）
const LIMIT_BYTES = 128 * 1024 * 1024;
const FORMAT = "mujica-server";

const STALE_DAYS = 30;

type Counts = { playlists: number; history: number; records: number };
// 読み込んだバックアップ。counts は、暗号化されているときは、復号するまで分からない。passphrase は、この画面の中だけに持つ（保存しない）
type Preview = { name: string; json: string; counts: Counts | null; passphrase?: string; report: ServerRestoreReport };
// 暗号化されたファイルを選んだあと、パスフレーズの入力を待っている状態
type Locked = { name: string; json: string };

// ファイルの本文を、サーバーのバックアップとして読めるか確かめ、含まれる件数を数える
function summarize(json: string): Counts | null {
  try {
    const data: unknown = JSON.parse(json);
    if (!data || typeof data !== "object" || (data as { format?: unknown }).format !== FORMAT) return null;
    const count = (key: string) => {
      const value = (data as Record<string, unknown>)[key];
      return Array.isArray(value) ? value.length : 0;
    };
    return { playlists: count("playlists"), history: count("history"), records: count("listening") };
  } catch {
    return null;
  }
}

// 端末に保存する。デスクトップ版は OS の保存ダイアログ、ブラウザーはダウンロード
async function saveFile(json: string, name: string): Promise<boolean> {
  if (isTauri()) return invoke<boolean>("save_desktop_backup", { json, name });
  const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  try {
    link.click();
    return true;
  } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

// 見つからなかった曲の名前の例（先頭の 3 曲）
function sampleNames(report: ServerRestoreReport): string {
  return report.unmatched.slice(0, 3).map((track) => track.title || track.path).join(t("bk.pendingJoin"));
}

function Matched({ report }: { report: ServerRestoreReport }) {
  const found = report.matched_by_hash + report.matched_by_info;
  return (
    <>
      {found > 0 && <span className="set-note">{t("sbk.matched", { found })}</span>}
      {report.matched_by_info > 0 && <span className="set-note">{t("sbk.matchedInfo", { count: report.matched_by_info })}</span>}
      {report.unmatched_total > 0 && (
        <span className="set-note">{t("sbk.unmatched", { count: report.unmatched_total, names: sampleNames(report) })}</span>
      )}
    </>
  );
}

// サーバーに保存されているもの（プレイリスト・お気に入り・スター付き・再生の記録）のバックアップ。
// 曲は内容の指紋で見分けるので、フォルダ構成が変わっても、サーバーを入れ直しても戻せる
export function ServerBackupSettings() {
  const { listeningScope } = useLibrary();
  const baseUrl = listeningScope.startsWith("server:") ? listeningScope.slice(7) : "";
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [encrypt, setEncrypt] = useState(false);
  const [passphrase, setPassphrase] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [locked, setLocked] = useState<Locked | null>(null);
  const [unlock, setUnlock] = useState("");
  const [result, setResult] = useState<ServerRestoreReport | null>(null);
  const [exportedAt, setExportedAt] = useState<number | null>(() => readExportedAt(baseUrl));
  const desktop = isTauri();
  const [folder, setFolder] = useState<string | null>(null);
  const [auto, setAuto] = useState<AutoState>(() => readAutoState(baseUrl));
  // デスクトップ版は、自動保存の保存先を、Rust 側に覚えてあるものから読む
  useEffect(() => {
    if (!desktop) return;
    void invoke<string | null>("server_backup_folder").then(setFolder).catch(() => setFolder(null));
  }, [desktop]);
  if (!baseUrl) return null;
  const staleDays = exportedAt === null ? null : Math.floor((Date.now() - exportedAt) / 86_400_000);

  let host = "";
  try {
    host = new URL(baseUrl).host;
  } catch {
    // 接続先の形が読めなければ、復元先の表示を省く
  }

  async function exportFile() {
    if (encrypt) {
      const problem = passphraseProblem(passphrase, confirmation);
      if (problem) {
        setMessage(t(problem === "short" ? "sbk.passphraseShort" : "sbk.passphraseMismatch"));
        return;
      }
    }
    setBusy(true);
    setMessage(null);
    try {
      const json = await downloadServerBackup(baseUrl, encrypt ? passphrase : undefined);
      const name = `mujica-backup-server-${new Date().toISOString().slice(0, 10)}${encrypt ? ".encrypted" : ""}.json`;
      if (await saveFile(json, name)) {
        setMessage(t(encrypt ? "sbk.exportedEncrypted" : "bk.exported"));
        if (encrypt) {
          setPassphrase("");
          setConfirmation("");
        }
        rememberExportedAt(baseUrl, Date.now());
        setExportedAt(Date.now());
      }
    } catch (error) {
      setMessage(t("bk.exportFailed", { error: error instanceof Error ? error.message : String(error) }));
    } finally {
      setBusy(false);
    }
  }

  // 自動保存の保存先を選ぶ。選んだら、すぐ 1 回保存する
  async function chooseFolder() {
    setBusy(true);
    setMessage(null);
    try {
      const chosen = await invoke<string | null>("choose_server_backup_folder");
      if (!chosen) return;
      setFolder(chosen);
      await runAutoServerBackup(baseUrl, { force: true });
      setAuto(readAutoState(baseUrl));
      setExportedAt(readExportedAt(baseUrl));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function stopAuto() {
    setBusy(true);
    setMessage(null);
    try {
      await invoke("clear_server_backup_folder");
      setFolder(null);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function loadFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    setPreview(null);
    setResult(null);
    setMessage(null);
    setLocked(null);
    setUnlock("");
    setBusy(true);
    try {
      if (file.size > LIMIT_BYTES) throw new Error(t("sbk.tooBig"));
      const json = await file.text();
      // 暗号化されたファイルは、パスフレーズを入力してもらってから、確認に進む
      if (isEncryptedBackup(json)) {
        setLocked({ name: file.name, json });
        return;
      }
      const counts = summarize(json);
      if (!counts) {
        setMessage(t("sbk.notBackup"));
        return;
      }
      // 戻したらどうなるかを、何も書き込まずに、サーバーに確かめる
      setPreview({ name: file.name, json, counts, report: await restoreServerBackup(baseUrl, json, true) });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  // 暗号化されたバックアップを、パスフレーズで開く（違っていれば、サーバーが断り、何も書き込まれない）
  async function openLocked() {
    if (!locked) return;
    setBusy(true);
    setMessage(null);
    try {
      const report = await restoreServerBackup(baseUrl, locked.json, true, unlock);
      setPreview({ name: locked.name, json: locked.json, counts: null, passphrase: unlock, report });
      setLocked(null);
      setUnlock("");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function restore(prepared: Preview) {
    setConfirming(false);
    setBusy(true);
    setMessage(null);
    try {
      setResult(await restoreServerBackup(baseUrl, prepared.json, false, prepared.passphrase));
      setPreview(null);
    } catch (error) {
      setMessage(t("bk.restoreFailed", { error: error instanceof Error ? error.message : String(error) }));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="set-section">
      <h2>{t("sbk.title")}</h2>
      <p className="set-note">{t("sbk.note")}</p>
      <p className="set-note">{t("sbk.note2")}</p>
      {exportedAt === null ? (
        <p className="set-msg ng">{t("sbk.neverExported")}</p>
      ) : (
        <p className={staleDays !== null && staleDays >= STALE_DAYS ? "set-msg ng" : "set-note"}>
          {t("sbk.lastExport", { date: new Date(exportedAt).toLocaleDateString(currentLocale()) })}
          {staleDays !== null && staleDays >= STALE_DAYS ? ` ${t("sbk.staleExport", { days: staleDays })}` : ""}
        </p>
      )}
      <div className="set-row">
        <button type="button" className="btn" disabled={busy} onClick={() => void exportFile()}>{t("bk.export")}</button>
        <button type="button" className="btn" disabled={busy} onClick={() => input.current?.click()}>{t("bk.choose")}</button>
        <input ref={input} type="file" accept=".json,application/json" onChange={(event) => void loadFile(event)} hidden />
      </div>
      <div className="set-pref-list">
        <label className="set-pref-row set-switch">
          <span className="set-switch-copy">
            <span className="set-label" id="sbk-encrypt">{t("sbk.encrypt")}</span>
            <span className="set-switch-description" id="sbk-encrypt-description">{t("sbk.encryptNote")}</span>
          </span>
          <span className="set-switch-control">
            <input
              type="checkbox"
              role="switch"
              checked={encrypt}
              disabled={busy}
              aria-labelledby="sbk-encrypt"
              aria-describedby="sbk-encrypt-description"
              onChange={(event) => setEncrypt(event.currentTarget.checked)}
            />
            <span aria-hidden="true" className="set-switch-track" />
          </span>
        </label>
      </div>
      {encrypt && (
        <div className="set-pref-list">
          <div className="set-pref-row">
            <div className="set-switch-copy">
              <input
                type="password"
                className="set-input"
                autoComplete="new-password"
                placeholder={t("sbk.passphrase")}
                aria-label={t("sbk.passphrase")}
                value={passphrase}
                disabled={busy}
                onChange={(event) => setPassphrase(event.currentTarget.value)}
              />
              <input
                type="password"
                className="set-input"
                autoComplete="new-password"
                placeholder={t("sbk.passphraseConfirm")}
                aria-label={t("sbk.passphraseConfirm")}
                value={confirmation}
                disabled={busy}
                onChange={(event) => setConfirmation(event.currentTarget.value)}
              />
            </div>
          </div>
        </div>
      )}
      {locked && (
        <div className="set-pref-list">
          <div className="set-pref-row">
            <div className="set-switch-copy">
              <span className="set-label">{locked.name}</span>
              <span className="set-note">{t("sbk.locked")}</span>
              <input
                type="password"
                className="set-input"
                autoComplete="off"
                placeholder={t("sbk.passphraseEnter")}
                aria-label={t("sbk.passphraseEnter")}
                value={unlock}
                disabled={busy}
                onChange={(event) => setUnlock(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && unlock) void openLocked();
                }}
              />
            </div>
          </div>
          <div className="set-pref-row">
            <button type="button" className="btn primary" disabled={busy || !unlock} onClick={() => void openLocked()}>{t("sbk.open")}</button>
            <button type="button" className="btn" disabled={busy} onClick={() => { setLocked(null); setUnlock(""); }}>{t("common.cancel")}</button>
          </div>
        </div>
      )}
      {desktop && (
        <div className="set-pref-list">
          <div className="set-pref-row">
            <div className="set-switch-copy">
              <span className="set-label">{t("sbk.autoLabel")}</span>
              <span className="set-note">{t("sbk.autoNote")}</span>
              <span className="set-note">{t("sbk.autoPlain")}</span>
              <span className="set-note">{folder ? t("sbk.autoFolder", { folder }) : t("sbk.autoNone")}</span>
              {folder && auto.error && auto.failedAt !== undefined && auto.failedAt > (auto.savedAt ?? 0) && (
                <span className="set-msg ng">{t("sbk.autoFailed", { error: auto.error })}</span>
              )}
            </div>
          </div>
          <div className="set-pref-row">
            <button type="button" className="btn" disabled={busy} onClick={() => void chooseFolder()}>{t("sbk.autoChoose")}</button>
            {folder && <button type="button" className="btn" disabled={busy} onClick={() => void stopAuto()}>{t("sbk.autoStop")}</button>}
          </div>
        </div>
      )}
      {preview && (
        <div className="set-pref-list">
          <div className="set-pref-row">
            <div className="set-switch-copy">
              <span className="set-label">{preview.name}</span>
              {host && <span className="set-note">{t("bk.target", { server: host })}</span>}
              {preview.counts && (
                <span className="set-note">{t("sbk.preview", { playlists: preview.counts.playlists, history: preview.counts.history, records: preview.counts.records })}</span>
              )}
              <Matched report={preview.report} />
            </div>
          </div>
          <div className="set-pref-row">
            <button type="button" className="btn primary" disabled={busy} onClick={() => setConfirming(true)}>{t("bk.restoreBtn")}</button>
            <button type="button" className="btn" disabled={busy} onClick={() => setPreview(null)}>{t("common.cancel")}</button>
          </div>
        </div>
      )}
      {message && <p className="set-msg" role="status">{message}</p>}
      {result && (
        <div role="status">
          <p className="set-note">
            {t("sbk.result", { created: result.playlists_created, skipped: result.playlists_skipped, history: result.history_added })}
          </p>
          {result.playlists_completed > 0 && <p className="set-note">{t("sbk.resultCompleted", { count: result.playlists_completed })}</p>}
          {result.safety_copy && <p className="set-note">{t("sbk.safetyCopy", { name: result.safety_copy })}</p>}
          {result.unmatched_total > 0 && (
            <p className="set-note">{t("sbk.unmatched", { count: result.unmatched_total, names: sampleNames(result) })}</p>
          )}
        </div>
      )}
      {confirming && preview && createPortal(
        <ConfirmDialog
          title={t("bk.confirmTitle")}
          message={t("sbk.confirmMsg", { target: host ? t("bk.confirmTarget", { server: host }) : "" })}
          confirmLabel={t("bk.confirmBtn")}
          tone="primary"
          onConfirm={() => void restore(preview)}
          onCancel={() => setConfirming(false)}
        />,
        document.body,
      )}
    </section>
  );
}
