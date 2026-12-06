import { useMemo, useRef, useState, useSyncExternalStore, type ChangeEvent } from "react";
import { createPortal } from "react-dom";
import { exportDesktopBackup, previewDesktopBackup, restoreDesktopBackup } from "../deviceBackup/desktopBackup";
import { countUnresolvedTracks } from "../deviceBackup/merge";
import { useLibrary } from "../library/LibraryContext";
import { ConfirmDialog } from "./ConfirmDialog";
import { currentLocale, t } from "../i18n";

type Preview = Awaited<ReturnType<typeof previewDesktopBackup>> & { name: string };
type Result = Awaited<ReturnType<typeof restoreDesktopBackup>>;

const LIBRARY_LABEL = { server: "bk.libServer", device: "bk.libDevice", demo: "bk.libDemo" } as const;
// 数の書き方は t() が今の言語で整える

// 設定のタブを離れて戻っても、再読み込みが必要なことを伝える。
let preferencesRestored = false;
const getPreferencesRestored = () => preferencesRestored;
const reloadNotice = new EventTarget();
function watchReloadNotice(listener: () => void) {
  reloadNotice.addEventListener("change", listener);
  return () => reloadNotice.removeEventListener("change", listener);
}

function serverHost(scope: string): string | undefined {
  if (!scope.startsWith("server:")) return undefined;
  try {
    return new URL(scope.slice(7)).host;
  } catch {
    return undefined;
  }
}

export function BackupSettings() {
  const { listeningScope, reload, resolveMemory, loading, serverError, deviceError } = useLibrary();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const needsReload = useSyncExternalStore(watchReloadNotice, getPreferencesRestored);
  const unresolved = useMemo(() => preview?.scope === listeningScope && !loading && !serverError && !deviceError
    ? countUnresolvedTracks(preview.backup, resolveMemory) : 0,
  [preview, listeningScope, loading, serverError, deviceError, resolveMemory]);
  const server = serverHost(listeningScope);

  async function exportFile() {
    setBusy(true);
    setMessage(null);
    try {
      if (await exportDesktopBackup(listeningScope)) setMessage(t("bk.exported"));
    } catch (error) {
      setMessage(t("bk.exportFailed", { error: error instanceof Error ? error.message : String(error) }));
    } finally {
      setBusy(false);
    }
  }

  async function loadFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    setPreview(null);
    setMessage(null);
    setResult(null);
    setBusy(true);
    try {
      setPreview({ ...await previewDesktopBackup(file, listeningScope), name: file.name });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function restore(prepared: Preview) {
    setConfirming(false);
    if (prepared.scope !== listeningScope) {
      setPreview(null);
      setMessage(t("bk.changedServer"));
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const restored = await restoreDesktopBackup(prepared.backup, listeningScope);
      if (restored.created > 0) reload();
      setResult(restored);
      if (restored.preferences > 0) {
        preferencesRestored = true;
        reloadNotice.dispatchEvent(new Event("change"));
      }
      setPreview(null);
    } catch (error) {
      setMessage(t("bk.restoreFailed", { error: error instanceof Error ? error.message : String(error) }));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="set-section">
      <h2>{t("bk.title")}</h2>
      <p className="set-note">{t("bk.note1")}</p>
      <p className="set-note">{t("bk.note2")}</p>
      <div className="set-row">
        <button type="button" className="btn" disabled={busy || needsReload} onClick={() => void exportFile()}>{t("bk.export")}</button>
        <button type="button" className="btn" disabled={busy || needsReload} onClick={() => input.current?.click()}>{t("bk.choose")}</button>
        <input ref={input} type="file" accept=".json,application/json" onChange={(event) => void loadFile(event)} hidden />
      </div>
      {preview && (
        <div className="set-pref-list">
          <div className="set-pref-row">
            <div className="set-switch-copy">
              <span className="set-label">{preview.name}</span>
              <span className="set-note">{new Date(preview.backup.createdAt).toLocaleString(currentLocale())} · {t(LIBRARY_LABEL[preview.backup.library])}</span>
              {server && <span className="set-note">{t("bk.target", { server })}</span>}
              <span className="set-note">
                {t("bk.previewA", { settings: Object.keys(preview.backup.preferences).length, listens: preview.backup.listens.length })}
              </span>
              <span className="set-note">
                {t("bk.previewLists", {
                  current: t("personal.current"), a: preview.backup.profile.lists["personal-current"].length,
                  favorites: t("personal.favorites"), b: preview.backup.profile.lists["personal-favorites"].length,
                  c: preview.backup.profile.past.length,
                })}
              </span>
              <span className="set-note">
                {t("bk.previewPlaylists", { added: preview.playlists.ready.length, same: preview.playlists.skipped, held: preview.playlists.pending.length })}
              </span>
              {unresolved > 0 && (
                <span className="set-note">{t("bk.unresolved", { count: unresolved })}</span>
              )}
            </div>
          </div>
          {preview.playlists.pending.length > 0 && (
            <div className="set-pref-row">
              <p className="set-note">{
                preview.playlists.unavailable ? t("bk.unavailable")
                  : preview.native
                    ? t("bk.pendingLists", { names: preview.playlists.pending.slice(0, 4).map(({ name, count }) => t("bk.pendingItem", { name, count })).join(t("bk.pendingJoin")), more: preview.playlists.pending.length > 4 ? t("bk.pendingMore") : "" })
                    : t("bk.desktopOnly")
              }</p>
            </div>
          )}
          <div className="set-pref-row">
            <button type="button" className="btn primary" disabled={busy} onClick={() => setConfirming(true)}>{t("bk.restoreBtn")}</button>
            <button type="button" className="btn" disabled={busy} onClick={() => setPreview(null)}>{t("common.cancel")}</button>
          </div>
        </div>
      )}
      {message && <p className="set-msg" role="status">{message}</p>}
      {result && (
        <div role="status">
          {result.history && <p className="set-note">{t("bk.historyMerged", { added: result.history.added, updated: result.history.updated })}</p>}
          <p className="set-note">{t("bk.playlistsResult", { created: result.created, skipped: result.skipped, pending: result.pending })}</p>
          {result.errors.length > 0 && (
            <p className="set-msg ng">{t("bk.errorsResult", { count: result.errors.length, errors: result.errors.slice(0, 4).join(" "), afterApply: needsReload ? t("bk.afterApply") : "" })}</p>
          )}
        </div>
      )}
      {needsReload && (
        <div className="set-row">
          <button type="button" className="btn" onClick={() => window.location.reload()}>{t("bk.apply")}</button>
          <span className="set-note">{t("bk.applyNote")}</span>
        </div>
      )}
      {confirming && preview && createPortal(
        <ConfirmDialog
          title={t("bk.confirmTitle")}
          message={t("bk.confirmMsg", { target: server ? t("bk.confirmTarget", { server }) : "" })}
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
