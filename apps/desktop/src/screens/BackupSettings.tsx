import { useMemo, useRef, useState, useSyncExternalStore, type ChangeEvent } from "react";
import { createPortal } from "react-dom";
import { exportDesktopBackup, previewDesktopBackup, restoreDesktopBackup } from "../deviceBackup/desktopBackup";
import { countUnresolvedTracks } from "../deviceBackup/merge";
import { useLibrary } from "../library/LibraryContext";
import { ConfirmDialog } from "./ConfirmDialog";

type Preview = Awaited<ReturnType<typeof previewDesktopBackup>> & { name: string };
type Result = Awaited<ReturnType<typeof restoreDesktopBackup>>;

const LIBRARY_LABEL = { server: "接続中のライブラリ", device: "端末のライブラリ", demo: "デモのライブラリ" } as const;
const number = new Intl.NumberFormat("ja-JP");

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
      if (await exportDesktopBackup(listeningScope)) setMessage("バックアップを書き出しました。");
    } catch (error) {
      setMessage(`書き出せませんでした。${error instanceof Error ? error.message : String(error)}`);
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
      setMessage("接続先が変わりました。バックアップを選び直してください。");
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
      setMessage(`復元できませんでした。${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="set-section">
      <h2>バックアップと復元</h2>
      <p className="set-note">端末の設定、いまのライブラリの再生履歴と個人リスト、端末だけのプレイリストをファイルに保存します。</p>
      <p className="set-note">音源、ダウンロード済みのファイル、サーバーの共有プレイリスト、接続先は含みません。</p>
      <div className="set-row">
        <button type="button" className="btn" disabled={busy || needsReload} onClick={() => void exportFile()}>書き出す…</button>
        <button type="button" className="btn" disabled={busy || needsReload} onClick={() => input.current?.click()}>バックアップを選ぶ…</button>
        <input ref={input} type="file" accept=".json,application/json" onChange={(event) => void loadFile(event)} hidden />
      </div>
      {preview && (
        <div className="set-pref-list">
          <div className="set-pref-row">
            <div className="set-switch-copy">
              <span className="set-label">{preview.name}</span>
              <span className="set-note">{new Date(preview.backup.createdAt).toLocaleString("ja-JP")} · {LIBRARY_LABEL[preview.backup.library]}</span>
              {server && <span className="set-note">復元先 {server}</span>}
              <span className="set-note">
                設定 {number.format(Object.keys(preview.backup.preferences).length)} 項目 · 再生履歴 {number.format(preview.backup.listens.length)} 件
              </span>
              <span className="set-note">
                マイブーム {number.format(preview.backup.profile.lists["personal-current"].length)} 曲 ·
                マイベスト {number.format(preview.backup.profile.lists["personal-favorites"].length)} 曲 ·
                過去の選曲 {number.format(preview.backup.profile.past.length)} 件
              </span>
              <span className="set-note">
                端末プレイリスト {number.format(preview.playlists.ready.length)} 件を追加 ·
                同じ内容 {number.format(preview.playlists.skipped)} 件 ·
                保留 {number.format(preview.playlists.pending.length)} 件
              </span>
              {unresolved > 0 && (
                <span className="set-note">履歴や個人リストのうち、いまのライブラリで見つからない {number.format(unresolved)} 曲も記録として復元します。</span>
              )}
            </div>
          </div>
          {preview.playlists.pending.length > 0 && (
            <div className="set-pref-row">
              <p className="set-note">{
                preview.playlists.unavailable ? "端末プレイリストを読み込めなかったため保留します。履歴と設定は復元できます。"
                  : preview.native
                    ? `原本が足りないリスト（${preview.playlists.pending.slice(0, 4).map(({ name, count }) => `「${name}」 ${count} 曲`).join("、")}${preview.playlists.pending.length > 4 ? " ほか" : ""}）は保留します。端末に音源を取り込んでから、同じバックアップを選び直せます。`
                    : "端末プレイリストはデスクトップアプリから復元できます。"
              }</p>
            </div>
          )}
          <div className="set-pref-row">
            <button type="button" className="btn primary" disabled={busy} onClick={() => setConfirming(true)}>この内容を復元…</button>
            <button type="button" className="btn" disabled={busy} onClick={() => setPreview(null)}>キャンセル</button>
          </div>
        </div>
      )}
      {message && <p className="set-msg" role="status">{message}</p>}
      {result && (
        <div role="status">
          {result.history && <p className="set-note">個人リストと過去の選曲を統合しました。履歴 {number.format(result.history.added)} 件を追加、{number.format(result.history.updated)} 件を更新しました。</p>}
          <p className="set-note">端末プレイリストは {number.format(result.created)} 件を追加、同じ内容 {number.format(result.skipped)} 件、保留 {number.format(result.pending)} 件です。</p>
          {result.errors.length > 0 && (
            <p className="set-msg ng">復元できなかった処理が {number.format(result.errors.length)} 件あります。{result.errors.slice(0, 4).join(" ")} {needsReload && "設定を反映したあと、"}同じファイルを再度選べます。</p>
          )}
        </div>
      )}
      {needsReload && (
        <div className="set-row">
          <button type="button" className="btn" onClick={() => window.location.reload()}>設定を反映する</button>
          <span className="set-note">アプリを再読み込みします。再生中なら再生が止まります。</span>
        </div>
      )}
      {confirming && preview && createPortal(
        <ConfirmDialog
          title="バックアップを復元しますか？"
          message={`${server ? `復元先は ${server} です。` : ""}ファイルに含まれる端末設定は上書きします。履歴やプレイリストは既存のものに追加し、同名で内容が違う端末プレイリストは別名で作成します。`}
          confirmLabel="復元する"
          tone="primary"
          onConfirm={() => void restore(preview)}
          onCancel={() => setConfirming(false)}
        />,
        document.body,
      )}
    </section>
  );
}
