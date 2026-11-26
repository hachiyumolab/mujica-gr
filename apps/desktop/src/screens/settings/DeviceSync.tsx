// 設定 → この端末と同期。前はライブラリの画面の上にボタンが並んでいたが、管理の操作なので設定に集めた。
// 開いたらすぐ、端末とサーバーの違い（端末だけ・サーバーだけ・両方）を数えて見せる（前はボタンを押すまで分からなかった）。
// そのうえで「端末だけの 12 曲をサーバーに送る」のように、何が起きるかを件数でボタンに書く。
// 送る・取り込むの途中は、その場に進み具合と「中止」を出す（時間のかかる操作は、進み具合と止める手段を見せる：P4）。
import { useCallback, useEffect, useRef, useState } from "react";
import {
  fetchSyncManifest,
  importFromServer,
  listLocalTracks,
  uploadFile,
  type LocalTrack,
  type SyncManifest,
} from "../../qiDrive/client";
import { albumKeyOf, planSync, uploadFolders, type SyncPlan } from "../syncPlan";
import { previewPlaylistSync, syncPlaylists } from "../playlistSync";
import { isConnectionError } from "../../qiDrive/errors";
import { formatCount } from "../format";
import { useLibrary } from "../library/LibraryContext";
import { useToast } from "../../ui/Toast";
import { ConfirmDialog } from "../../ui/Dialog";
import { ImportIcon, LaptopIcon, PlaylistIcon, ServerIcon, SyncIcon, UploadIcon, WarningIcon } from "../../icons";

type Props = {
  onOpenConnection: () => void;
};

// 比べた結果（端末の曲・サーバーの一覧・振り分け）
type Compared = { local: LocalTrack[]; manifest: SyncManifest; plan: SyncPlan };

// 時間のかかる操作の進み具合
type Progress = { label: string; done: number; total: number };

export function DeviceSync({ onOpenConnection }: Props) {
  const lib = useLibrary();
  const { notify } = useToast();
  const baseUrl = lib.baseUrl;
  const [deviceCount, setDeviceCount] = useState<number | null>(null); // 端末のライブラリの曲の数
  const [compared, setCompared] = useState<Compared | null>(null);
  const [comparing, setComparing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [pendingSync, setPendingSync] = useState<number | null>(null); // プレイリストを合わせる前の警告（サーバーに無い曲の数）
  const cancelRef = useRef(false); // 「中止」を押したか
  const working = progress !== null || lib.busy;

  // 端末とサーバーを比べる（開いたとき・操作のあと）
  const compare = useCallback(async () => {
    setComparing(true);
    setError(null);
    try {
      const local = await listLocalTracks("");
      setDeviceCount(local.length);
      if (!baseUrl) {
        setCompared(null);
        return;
      }
      const manifest = await fetchSyncManifest(baseUrl);
      const plan = planSync(
        local.map((t) => t.content_hash),
        manifest.tracks.map((t) => t.content_hash),
      );
      setCompared({ local, manifest, plan });
    } catch (e) {
      setCompared(null);
      setError(String(e));
    } finally {
      setComparing(false);
    }
  }, [baseUrl]);

  useEffect(() => {
    void compare();
  }, [compare]);

  // 端末の音声ファイルを取り込む
  async function importFiles() {
    const count = await lib.importToDevice();
    if (count !== null) void compare();
  }

  // 端末にだけある曲を、サーバーに送る。送り先は、そのアルバムの曲が多いサーバーのフォルダ（無ければルート）。
  // 同じ内容はサーバーが一つにまとめるので、二重にはならない
  async function sendDeviceOnly() {
    if (!baseUrl || !compared || working) return;
    const pending = new Set(compared.plan.onlyDevice);
    const folders = uploadFolders(compared.manifest.tracks);
    // 同じ内容は一度だけ送る
    const targets = compared.local
      .filter((t) => pending.has(t.content_hash))
      .filter((t, i, all) => all.findIndex((x) => x.content_hash === t.content_hash) === i);
    await runLoop("送っています", targets, async (track) => {
      const folder = folders.get(albumKeyOf(track.album_artist, track.artist, track.album)) ?? "";
      await uploadFile(baseUrl, folder, track.path);
    }, (done, failed, stopped) =>
      `${done} 件をサーバーに送りました${failed > 0 ? `（${failed} 件は失敗）` : ""}${stopped ? "。途中で中止しました" : ""}。`,
    );
  }

  // サーバーにだけある曲を、端末に取り込む。内容のハッシュを確かめてから登録する
  async function receiveServerOnly() {
    if (!baseUrl || !compared || working) return;
    const wanted = new Set(compared.plan.onlyServer);
    const targets = compared.manifest.tracks
      .filter((t): t is typeof t & { content_hash: string } => t.content_hash !== null && wanted.has(t.content_hash))
      .filter((t, i, all) => all.findIndex((x) => x.content_hash === t.content_hash) === i);
    await runLoop("取り込んでいます", targets, async (track) => {
      await importFromServer(baseUrl, track.id, track.content_hash);
    }, (done, failed, stopped) =>
      `${done} 件を端末に取り込みました${failed > 0 ? `（${failed} 件は失敗）` : ""}${stopped ? "。途中で中止しました" : ""}。`,
    );
  }

  // 1 件ずつ進め、進み具合を出す。「中止」を押したら、今の 1 件が終わったところで止める
  async function runLoop<T>(
    label: string,
    targets: T[],
    each: (item: T) => Promise<void>,
    summary: (done: number, failed: number, stopped: boolean) => string,
  ) {
    cancelRef.current = false;
    let done = 0;
    let failed = 0;
    setProgress({ label, done: 0, total: targets.length });
    for (const [i, item] of targets.entries()) {
      if (cancelRef.current) break;
      try {
        await each(item);
        done += 1;
      } catch {
        failed += 1;
      }
      setProgress({ label, done: i + 1, total: targets.length });
    }
    const stopped = cancelRef.current;
    setProgress(null);
    notify(summary(done, failed, stopped), failed > 0 ? { tone: "error" } : {});
    lib.reload();
    void compare();
  }

  // プレイリストを合わせる。先に、サーバーにまだ無い曲がプレイリストにあるかを数え、あれば確かめてもらう
  async function startPlaylistSync() {
    if (!baseUrl || working) return;
    try {
      const unsent = await previewPlaylistSync(baseUrl);
      if (unsent > 0) {
        setPendingSync(unsent);
        return;
      }
      await runPlaylistSync();
    } catch (e) {
      notify(`プレイリストを合わせられませんでした：${String(e)}`, { tone: "error" });
    }
  }

  async function runPlaylistSync() {
    if (!baseUrl) return;
    setProgress({ label: "プレイリストを合わせています", done: 0, total: 0 });
    try {
      notify(await syncPlaylists(baseUrl));
      lib.reload();
    } catch (e) {
      notify(`プレイリストを合わせられませんでした：${String(e)}`, { tone: "error" });
    } finally {
      setProgress(null);
    }
  }

  const plan = compared?.plan ?? null;
  const unreachable = error !== null && isConnectionError(error);

  return (
    <div className="set-stack">
      {/* ===== この端末のライブラリ ===== */}
      <section className="card set-card">
        <div className="set-card-head">
          <LaptopIcon className="set-card-icon" />
          <div>
            <h3>この端末のライブラリ</h3>
            <p>この端末に取り込んだ曲です。サーバーにつながらなくても聴けます（サイドバーの「この端末」で開きます）。</p>
          </div>
        </div>
        <div className="set-row-between">
          <span className="set-figure">
            {deviceCount === null ? "—" : formatCount(deviceCount)}
            <small> 曲</small>
          </span>
          <button type="button" className="btn primary" disabled={working} onClick={() => void importFiles()}>
            <ImportIcon />
            音声ファイルを取り込む
          </button>
        </div>
      </section>

      {/* ===== サーバーとの違い ===== */}
      <section className="card set-card">
        <div className="set-card-head">
          <ServerIcon className="set-card-icon" />
          <div>
            <h3>サーバーとの違い</h3>
            <p>同じ曲は音声の中身で見分けるので、名前やタグが違っても二重にはなりません。</p>
          </div>
          {baseUrl && (
            <button type="button" className="btn set-card-aside" disabled={comparing || working} onClick={() => void compare()}>
              <SyncIcon />
              {comparing ? "比べています…" : "比べ直す"}
            </button>
          )}
        </div>

        {!baseUrl ? (
          <div className="set-note">
            <span>サーバーの接続先を設定すると、端末とサーバーの曲を比べて、送ったり取り込んだりできます。</span>
            <button type="button" className="link" onClick={onOpenConnection}>
              接続を設定する
            </button>
          </div>
        ) : error ? (
          <div className="banner danger" role="alert">
            <WarningIcon />
            <span>{unreachable ? "サーバーにつながりません。接続先と Tailscale を確かめてください。" : `比べられませんでした：${error}`}</span>
            <button type="button" className="link" onClick={() => void compare()}>
              もう一度
            </button>
          </div>
        ) : (
          <>
            <dl className="sync-stats" aria-busy={comparing}>
              <div>
                <dt>端末だけ</dt>
                <dd>{plan ? formatCount(plan.onlyDevice.length) : "—"}</dd>
              </div>
              <div>
                <dt>サーバーだけ</dt>
                <dd>{plan ? formatCount(plan.onlyServer.length) : "—"}</dd>
              </div>
              <div>
                <dt>両方</dt>
                <dd>{plan ? formatCount(plan.shared.length) : "—"}</dd>
              </div>
            </dl>
            <div className="sync-actions">
              <div className="sync-action">
                <button
                  type="button"
                  className="btn"
                  disabled={working || !plan || plan.onlyDevice.length === 0}
                  onClick={() => void sendDeviceOnly()}
                >
                  <UploadIcon />
                  {plan && plan.onlyDevice.length > 0 ? `端末だけの ${formatCount(plan.onlyDevice.length)} 曲をサーバーに送る` : "端末だけの曲はありません"}
                </button>
                <p>送り先は、そのアルバムの曲がいちばん多いサーバーのフォルダです（無ければルート）。端末の音声はそのまま残ります。</p>
              </div>
              <div className="sync-action">
                <button
                  type="button"
                  className="btn"
                  disabled={working || !plan || plan.onlyServer.length === 0}
                  onClick={() => void receiveServerOnly()}
                >
                  <ImportIcon />
                  {plan && plan.onlyServer.length > 0
                    ? `サーバーだけの ${formatCount(plan.onlyServer.length)} 曲を端末に取り込む`
                    : "サーバーだけの曲はありません"}
                </button>
                <p>音声を端末に保存し、中身が記録と同じことを確かめてから登録します。</p>
              </div>
            </div>
          </>
        )}

        {/* 進み具合（送る・取り込むの途中） */}
        {progress && progress.total > 0 && (
          <div className="sync-progress" role="status">
            <div className="sync-progress-text">
              {progress.label}（{progress.done} / {progress.total}）…
            </div>
            <div className="job-bar" aria-hidden="true">
              <div className="job-bar-fill" style={{ width: `${(progress.done / progress.total) * 100}%` }} />
            </div>
            <button type="button" className="btn" onClick={() => (cancelRef.current = true)}>
              中止
            </button>
          </div>
        )}
      </section>

      {/* ===== プレイリスト ===== */}
      <section className="card set-card">
        <div className="set-card-head">
          <PlaylistIcon className="set-card-icon" />
          <div>
            <h3>プレイリスト</h3>
            <p>
              端末とサーバーのプレイリストを合わせます。一度つないだプレイリストは、名前を変えても同じものとして扱います。
              内容が違えば新しく変えたほうを採用し、変える前の版は残ります。
            </p>
          </div>
        </div>
        <div className="set-row-between">
          <span className="set-muted">
            {progress && progress.total === 0 ? `${progress.label}…` : "相手に無い曲は入れず、件数だけ知らせます。"}
          </span>
          <button type="button" className="btn" disabled={!baseUrl || working} onClick={() => void startPlaylistSync()}>
            <SyncIcon />
            プレイリストを合わせる
          </button>
        </div>
      </section>

      {pendingSync !== null && (
        <ConfirmDialog
          title="サーバーに無い曲があります"
          confirmLabel="このまま合わせる"
          body={
            <>
              端末のプレイリストに、まだサーバーに送っていない曲が {pendingSync} 件あります。その曲はサーバーのプレイリストには入りません。
              <br />
              先に「端末だけの曲をサーバーに送る」を行うと、すべての曲がそろいます。
            </>
          }
          onCancel={() => setPendingSync(null)}
          onConfirm={() => {
            setPendingSync(null);
            void runPlaylistSync();
          }}
        />
      )}
    </div>
  );
}
