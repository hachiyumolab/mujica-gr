import { isTauri } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { useState } from "react";
import { useLibrary } from "../library/LibraryContext";
import { fetchSyncManifest, importFromServer, importLocalFiles, listLocalTracks, uploadFile } from "../qiDrive/client";
import { AUDIO_EXTENSIONS } from "../qiDrive/paths";
import { previewPlaylistSync, syncPlaylists } from "./playlistSync";
import { albumKeyOf, planSync, uploadFolders } from "./syncPlan";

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
      setNotice(`プレイリストを合わせられませんでした：${String(e)}`);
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
      setNotice(`プレイリストを合わせられませんでした：${String(e)}`);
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
        setNotice(`取り込んでいます（${i + 1} / ${targets.length}）…`);
        try {
          await importFromServer(baseUrl, track.id, track.content_hash);
          got += 1;
        } catch {
          failed += 1;
        }
      }
      setNotice(`${got} 件を端末に取り込みました${failed > 0 ? `（${failed} 件は失敗）` : ""}。`);
      reload();
    } catch (e) {
      setNotice(`取り込めませんでした：${String(e)}`);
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
        setNotice(`送っています（${i + 1} / ${targets.length}）…`);
        const folder = folders.get(albumKeyOf(track.album_artist, track.artist, track.album)) ?? "";
        try {
          await uploadFile(baseUrl, folder, track.path);
          sent += 1;
        } catch {
          failed += 1;
        }
      }
      setNotice(
        `${sent} 件を送りました${failed > 0 ? `（${failed} 件は失敗）` : ""}。送り先はアルバムごとのフォルダです。`,
      );
      reload();
    } catch (e) {
      setNotice(`送れませんでした：${String(e)}`);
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
        `端末だけ ${plan.onlyDevice.length} 件（サーバーに送れます）・サーバーだけ ${plan.onlyServer.length} 件・両方 ${plan.shared.length} 件`,
      );
    } catch (e) {
      setNotice(`比べられませんでした：${String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  // 端末の音声ファイルを選んで、この端末のライブラリに取り込む
  async function importToDevice() {
    if (busy) return;
    setBusy(true);
    try {
      const picked = await open({ multiple: true, filters: [{ name: "音声", extensions: AUDIO_EXTENSIONS }] });
      if (picked === null) return;
      const files = Array.isArray(picked) ? picked : [picked];
      const imported = await importLocalFiles(files);
      setNotice(`${imported.length} 件を端末のライブラリに取り込みました（同じ内容は一つにまとめます）`);
      reload();
    } catch (e) {
      setNotice(`取り込めませんでした：${String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  const inApp = isTauri();
  const canSync = !!baseUrl && !busy && pendingSync === null && inApp;
  return (
    <div className="set-stack">
      {!inApp && <p className="set-note">取り込みと同期はアプリで行えます。</p>}
      <section className="set-section">
        <h2>この端末に曲を追加</h2>
        <div className="set-pref-row">
          <p className="set-note">端末上の音声ファイルをライブラリに取り込みます。</p>
          <button type="button" className="btn" disabled={!inApp || busy} onClick={importToDevice}>音声ファイルを選ぶ</button>
        </div>
      </section>
      <section className="set-section">
        <h2>サーバーと同期</h2>
        {inApp && !baseUrl && (
          <p className="set-note">
            同期するには <button type="button" className="link" onClick={onOpenSettings}>サーバーの接続先を設定</button> してください。
          </p>
        )}
        <div className="set-pref-list">
          <div className="set-pref-row">
            <span className="set-label">曲の件数を比較</span>
            <button type="button" className="btn" disabled={!canSync} onClick={compareWithServer}>サーバーと比べる</button>
          </div>
          <div className="set-pref-row">
            <span className="set-label">端末にだけある曲</span>
            <button type="button" className="btn" disabled={!canSync} onClick={sendDeviceOnly}>サーバーに送る</button>
          </div>
          <div className="set-pref-row">
            <span className="set-label">サーバーにだけある曲</span>
            <button type="button" className="btn" disabled={!canSync} onClick={receiveServerOnly}>端末に取り込む</button>
          </div>
          <div className="set-pref-row">
            <span className="set-label">プレイリスト</span>
            <button type="button" className="btn" disabled={!canSync} onClick={syncPlaylistsNow}>プレイリストを合わせる</button>
          </div>
        </div>
        {pendingSync !== null && (
          <div className="banner" role="alert">
            <span>未アップロードの曲が {pendingSync} 件あります。その曲はサーバーのプレイリストには入りません。</span>
            <button type="button" className="link" onClick={runPendingSync}>このまま合わせる</button>
            <button type="button" className="link" onClick={() => setPendingSync(null)}>やめる</button>
          </div>
        )}
      </section>
      {notice && <p className="set-msg" role="status">{notice}</p>}
    </div>
  );
}
