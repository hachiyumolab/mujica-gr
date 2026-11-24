import { useEffect, useRef, useState } from "react";
import { demoFiles, demoTracks } from "../demo";
import { importTrack, listFiles, messageFor, startImportJob } from "../mujica";
import type { ImportJob, SourceEntry, Track } from "../mujica";

type Props = {
  url: string;
  demo: boolean;
  demoLibrary: Track[];
  onImported: (track: Track) => void;
  onLibrary: () => void;
  onJobStarted: (job: ImportJob) => void;
  onJobs: () => void;
};

export function Source({ url, demo, demoLibrary, onImported, onLibrary, onJobStarted, onJobs }: Props) {
  const [path, setPath] = useState("");
  const [folder, setFolder] = useState<{ path: string; entries: SourceEntry[] }>();
  const [failure, setFailure] = useState("");
  const [retry, setRetry] = useState(0);
  const [pending, setPending] = useState("");
  const [result, setResult] = useState<{ ok: boolean; message: string }>();
  const [added, setAdded] = useState<string[]>([]);
  const importDialog = useRef<HTMLDialogElement>(null);
  const startLock = useRef(false);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState("");
  const parts = path ? path.split("/") : [];

  useEffect(() => {
    let live = true;
    Promise.resolve().then(() => demo ? demoFiles(path) : listFiles(url, path)).then(
      (value) => { if (live) setFolder(value); },
      (error: unknown) => { if (live) setFailure(messageFor(error)); },
    );
    return () => { live = false; };
  }, [url, demo, path, retry]);

  function openFolder(next: string) {
    if (next === path) return;
    setFailure("");
    setResult(undefined);
    setFolder(undefined);
    setPath(next);
  }

  async function add(filePath: string) {
    setPending(filePath);
    setResult(undefined);
    try {
      const track = demo
        ? demoTracks.find((entry) => entry.source_path === filePath)
        : await importTrack(url, filePath);
      if (!track) throw new Error("曲を見つけられませんでした。");
      onImported(track);
      setAdded((paths) => [...paths, filePath]);
      setResult({ ok: true, message: `「${track.title ?? filePath.slice(filePath.lastIndexOf("/") + 1)}」をライブラリに追加しました。` });
    } catch (error) {
      setResult({ ok: false, message: messageFor(error) });
    } finally {
      setPending("");
    }
  }

  async function importFolder() {
    if (demo || !folder?.path || startLock.current) return;
    startLock.current = true;
    setStarting(true);
    setStartError("");
    try {
      const job = await startImportJob(url, folder.path);
      importDialog.current?.close();
      onJobStarted(job);
    } catch (error) {
      setStartError(messageFor(error));
    } finally {
      startLock.current = false;
      setStarting(false);
    }
  }

  function showSize(size: number | null) {
    return size === null ? "" : new Intl.NumberFormat("ja-JP", { style: "unit", unit: "megabyte", maximumFractionDigits: 1 }).format(size / 1_000_000);
  }

  return (
    <section className="screen">
      <div className="source-toolbar">
        <nav className="breadcrumbs" aria-label="フォルダの場所">
          <button className="text-button" onClick={() => openFolder("")} disabled={!!pending || !path}>Qi Drive</button>
          {parts.map((part, index) => (
            <span key={index}>
              <span aria-hidden="true"> / </span>
              <button className="text-button" disabled={!!pending || index === parts.length - 1} onClick={() => openFolder(parts.slice(0, index + 1).join("/"))}>
                {part}
              </button>
            </span>
          ))}
        </nav>
        <div className="source-actions">
          {!demo && !!folder?.path && (
            <button className="primary-button" disabled={!!pending} onClick={() => {
              setStartError("");
              importDialog.current?.showModal();
            }}>
              このフォルダを取り込む
            </button>
          )}
          <button className="secondary-button" onClick={onLibrary}>ライブラリへ</button>
        </div>
      </div>
      {result && <div className={result.ok ? "connection-ok" : "error"} role={result.ok ? "status" : "alert"}>{result.message}</div>}
      {failure ? (
        <div className="card message-card">
          <p className="error" role="alert">{failure}</p>
          <button className="secondary-button" onClick={() => { setFailure(""); setRetry((value) => value + 1); }}>再試行</button>
        </div>
      ) : (
        <div className="card source-list" aria-busy={!folder}>
          {!folder && <p className="inline-message" role="status">フォルダを読み込み中…</p>}
          {folder?.entries.length === 0 && <p className="inline-message">このフォルダは空です。</p>}
          {folder?.entries.map((entry) => {
            const fullPath = [folder.path, entry.name].filter(Boolean).join("/");
            const registered = added.includes(fullPath) || (demo && demoLibrary.some((track) => track.source_path === fullPath));
            return (
              <div className="source-row" key={entry.name}>
                {entry.kind === "folder" ? (
                  <button className="folder-button" disabled={!!pending} onClick={() => openFolder(fullPath)}>
                    <span aria-hidden="true">📁</span><strong>{entry.name}</strong><span aria-hidden="true">›</span>
                  </button>
                ) : (
                  <>
                    <span className="source-name" title={entry.name}>{entry.name}</span>
                    {entry.size !== null && <span className="source-size muted">{showSize(entry.size)}</span>}
                    <button className="secondary-button" disabled={!!pending || registered} onClick={() => void add(fullPath)}>
                      {pending === fullPath ? "追加中…" : registered ? "追加済み" : "追加"}
                    </button>
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}
      {!demo && (
        <dialog
          className="confirm-dialog"
          ref={importDialog}
          aria-labelledby="import-title"
          onCancel={(event) => { if (startLock.current) event.preventDefault(); }}
        >
          <h2 id="import-title">フォルダを取り込む</h2>
          <p className="import-path">{folder?.path}</p>
          <p>下の階層も含め、音声ファイルをライブラリに登録します。登録済みの曲はタグ情報を更新します。</p>
          {startError && <p className="error" role="alert">{startError}</p>}
          <div className="settings-actions">
            {startError && (
              <button className="text-button" disabled={starting} onClick={() => { importDialog.current?.close(); onJobs(); }}>
                取り込み状況を見る
              </button>
            )}
            <button className="secondary-button" autoFocus disabled={starting} onClick={() => importDialog.current?.close()}>キャンセル</button>
            <button className="primary-button" disabled={starting} onClick={() => void importFolder()}>
              {starting ? "開始中…" : "取り込みを開始"}
            </button>
          </div>
        </dialog>
      )}
    </section>
  );
}
