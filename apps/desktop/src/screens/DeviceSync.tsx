import { isTauri } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { useState } from "react";
import { useLibrary } from "../library/LibraryContext";
import { fetchSyncManifest, importFromServer, importLocalFiles, listLocalTracks, uploadFile } from "../qiDrive/client";
import { AUDIO_EXTENSIONS } from "../qiDrive/paths";
import { previewPlaylistSync, syncPlaylists } from "./playlistSync";
import { albumKeyOf, planSync, uploadFolders } from "./syncPlan";
import { t } from "../i18n";
import { describeError } from "../qiDrive/errors";

export function DeviceSync({ baseUrl, onOpenSettings }: { baseUrl: string; onOpenSettings: () => void }) {
  const { reload } = useLibrary();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingSync, setPendingSync] = useState<number | null>(null);

  // ===== 端末とサーバーのやりとり =====

  // 端末とサーバーのプレイリストを合わせる（片方だけの名前は作り、同じ名前は統合しない）
  // 先に、アップロードしていない曲がプレイリストにあるかを数える。あれば、続けるかを確認してもらう
  async function syncPlaylistsNow() {
    if (!baseUrl || busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const unsent = await previewPlaylistSync(baseUrl);
      if (unsent > 0) {
        setPendingSync(unsent);
        return;
      }
      setNotice(await syncPlaylists(baseUrl));
      reload();
    } catch (e) {
      setNotice(t("dsync.playlistFailed", { error: describeError(String(e)) }));
    } finally {
      setBusy(false);
    }
  }

  // 警告を見たうえで「このまま合わせる」を押したときの同期
  async function runPendingSync() {
    setPendingSync(null);
    if (!baseUrl || busy) return;
    setBusy(true);
    setNotice(null);
    try {
      setNotice(await syncPlaylists(baseUrl));
      reload();
    } catch (e) {
      setNotice(t("dsync.playlistFailed", { error: describeError(String(e)) }));
    } finally {
      setBusy(false);
    }
  }

  // サーバーにだけある曲を、端末に取り込む。内容のハッシュで比べ、足りない曲だけを取り込む。
  async function receiveServerOnly() {
    if (!baseUrl || busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const [local, manifest] = await Promise.all([listLocalTracks(""), fetchSyncManifest(baseUrl)]);
      const plan = planSync(
        local.map((t) => t.content_hash),
        manifest.tracks.map((t) => t.content_hash),
      );
      const wanted = new Set(plan.onlyServer);
      // 同じ内容は一度だけ取り込む
      const targets = manifest.tracks
        .filter((t): t is typeof t & { content_hash: string } => t.content_hash !== null && wanted.has(t.content_hash))
        .filter((t, i, all) => all.findIndex((x) => x.content_hash === t.content_hash) === i);
      let got = 0;
      let failed = 0;
      for (const [i, track] of targets.entries()) {
        setNotice(t("dsync.importing", { i: i + 1, n: targets.length }));
        try {
          await importFromServer(baseUrl, track.id, track.content_hash);
          got += 1;
        } catch {
          failed += 1;
        }
      }
      setNotice(failed > 0 ? t("dsync.importedPartial", { got, failed }) : t("dsync.imported", { got }));
      reload();
    } catch (e) {
      setNotice(t("dsync.importFailed", { error: describeError(String(e)) }));
    } finally {
      setBusy(false);
    }
  }

  // 端末にだけある曲を、サーバーに送る。送り先は、そのアルバムの曲が多いサーバーのフォルダ（無ければルート）。
  // 同じ内容はサーバーが一つにまとめるので、二重にはならない。
  async function sendDeviceOnly() {
    if (!baseUrl || busy) return;
    setBusy(true);
    try {
      const [local, manifest] = await Promise.all([listLocalTracks(""), fetchSyncManifest(baseUrl)]);
      const plan = planSync(
        local.map((t) => t.content_hash),
        manifest.tracks.map((t) => t.content_hash),
      );
      const pending = new Set(plan.onlyDevice);
      const folders = uploadFolders(manifest.tracks);
      // 同じ内容は一度だけ送る
      const targets = local
        .filter((t) => pending.has(t.content_hash))
        .filter((t, i, all) => all.findIndex((x) => x.content_hash === t.content_hash) === i);
      let sent = 0;
      let failed = 0;
      for (const [i, track] of targets.entries()) {
        setNotice(t("dsync.sending", { i: i + 1, n: targets.length }));
        const folder = folders.get(albumKeyOf(track.album_artist, track.artist, track.album)) ?? "";
        try {
          await uploadFile(baseUrl, folder, track.path);
          sent += 1;
        } catch {
          failed += 1;
        }
      }
      setNotice(
        failed > 0 ? t("dsync.sentPartial", { sent, failed }) : t("dsync.sent", { sent }),
      );
      reload();
    } catch (e) {
      setNotice(t("dsync.sendFailed", { error: describeError(String(e)) }));
    } finally {
      setBusy(false);
    }
  }

  // 端末のライブラリとサーバーの曲を、内容のハッシュで比べ、件数を表示する
  async function compareWithServer() {
    if (!baseUrl || busy) return;
    setBusy(true);
    try {
      const [local, manifest] = await Promise.all([listLocalTracks(""), fetchSyncManifest(baseUrl)]);
      const plan = planSync(
        local.map((t) => t.content_hash),
        manifest.tracks.map((t) => t.content_hash),
      );
      setNotice(
        t("dsync.compareResult", { onlyDevice: plan.onlyDevice.length, onlyServer: plan.onlyServer.length, shared: plan.shared.length }),
      );
    } catch (e) {
      setNotice(t("dsync.compareFailed", { error: describeError(String(e)) }));
    } finally {
      setBusy(false);
    }
  }

  // 端末の音声ファイルを選んで、この端末のライブラリに取り込む
  async function importToDevice() {
    if (busy) return;
    setBusy(true);
    try {
      const picked = await open({ multiple: true, filters: [{ name: t("dsync.audioFilter"), extensions: AUDIO_EXTENSIONS }] });
      if (picked === null) return;
      const files = Array.isArray(picked) ? picked : [picked];
      const imported = await importLocalFiles(files);
      setNotice(t("dsync.importedLocal", { count: imported.length }));
      reload();
    } catch (e) {
      setNotice(t("dsync.importFailed", { error: describeError(String(e)) }));
    } finally {
      setBusy(false);
    }
  }

  const inApp = isTauri();
  const canSync = !!baseUrl && !busy && pendingSync === null && inApp;
  return (
    <div className="set-stack">
      {!inApp && <p className="set-note">{t("dsync.appOnly")}</p>}
      <section className="set-section">
        <h2>{t("dsync.addTitle")}</h2>
        <div className="set-pref-row">
          <p className="set-note">{t("dsync.addNote")}</p>
          <button type="button" className="btn" disabled={!inApp || busy} onClick={importToDevice}>{t("dsync.pickFiles")}</button>
        </div>
      </section>
      <section className="set-section">
        <h2>{t("dsync.syncTitle")}</h2>
        {inApp && !baseUrl && (
          <p className="set-note">
            {(() => {
              const [before, after] = t("dsync.needServer", { link: "\u0001" }).split("\u0001");
              return <>{before}<button type="button" className="link" onClick={onOpenSettings}>{t("dsync.needServerLink")}</button>{after}</>;
            })()}
          </p>
        )}
        <div className="set-pref-list">
          <div className="set-pref-row">
            <span className="set-label">{t("dsync.compareLabel")}</span>
            <button type="button" className="btn" disabled={!canSync} onClick={compareWithServer}>{t("dsync.compareBtn")}</button>
          </div>
          <div className="set-pref-row">
            <span className="set-label">{t("dsync.onlyDeviceLabel")}</span>
            <button type="button" className="btn" disabled={!canSync} onClick={sendDeviceOnly}>{t("dsync.sendBtn")}</button>
          </div>
          <div className="set-pref-row">
            <span className="set-label">{t("dsync.onlyServerLabel")}</span>
            <button type="button" className="btn" disabled={!canSync} onClick={receiveServerOnly}>{t("dsync.receiveBtn")}</button>
          </div>
          <div className="set-pref-row">
            <span className="set-label">{t("nav.playlists")}</span>
            <button type="button" className="btn" disabled={!canSync} onClick={syncPlaylistsNow}>{t("dsync.syncPlaylists")}</button>
          </div>
        </div>
        {pendingSync !== null && (
          <div className="banner" role="alert">
            <span>{t("dsync.pendingWarn", { count: pendingSync })}</span>
            <button type="button" className="link" onClick={runPendingSync}>{t("dsync.goOn")}</button>
            <button type="button" className="link" onClick={() => setPendingSync(null)}>{t("lib.stop")}</button>
          </div>
        )}
      </section>
      {notice && <p className="set-msg" role="status">{notice}</p>}
    </div>
  );
}
