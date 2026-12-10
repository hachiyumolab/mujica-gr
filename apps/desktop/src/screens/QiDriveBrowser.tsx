// 音楽フォルダの閲覧画面。
// 音楽フォルダの中のフォルダを閲覧し、選んだ音声ファイルを Mujica のライブラリに登録する。
// フォルダはまとめて取り込める（進みは「取り込み状況」の画面で見る）。
import { useEffect, useRef, useState } from "react";
import "./QiDriveBrowser.css";
import { open } from "@tauri-apps/plugin-dialog";
import { listFolder, registerTrack, startImportJob, uploadFile, uploadWebFile, type FolderListing, type ImportJob } from "../qiDrive/client";
import { isAddable } from "../library/fileIntake";
import { ConfirmDialog } from "./ConfirmDialog";
import { AUDIO_EXTENSIONS, breadcrumbs, formatSize, isAudioFile, joinPath } from "../qiDrive/paths";
import { loadBaseUrl } from "../qiDrive/settings";
import { isConnectionError } from "../qiDrive/errors";
import { ServerConnectionRequired, ServerUnreachable } from "./ServerUnreachable";
import { useLibrary } from "../library/LibraryContext";
import {
  CheckIcon,
  ChevronRightIcon,
  FileIcon,
  FolderIcon,
  ImportIcon,
  NoteIcon,
  UploadIcon,
  WarningIcon,
} from "../icons";
import { t } from "../i18n";
import { describeError } from "../qiDrive/errors";
import { IS_PWA } from "../pwa";

const NOTICE_MS = 6000; // 操作の結果を出しておく時間

type Props = {
  onOpenSettings: () => void; // 接続先が無いときに「接続先を設定する」で、設定の「一般」へ移る
  onOpenJobs: () => void; // 取り込みを始めたあと「取り込み状況を見る」で移る
  onJobStarted?: (job: ImportJob) => void; // 取り込みを始めたことを知らせる（サイドバーの進み具合をすぐ出すため）
};

// 操作の結果。toJobs が真なら「取り込み状況を見る」も出す
type Notice = { text: string; toJobs?: boolean };

export function QiDriveBrowser({ onOpenSettings, onOpenJobs, onJobStarted }: Props) {
  // 接続先は「設定」画面で保存したものを使う（ここでは入力しない）
  const [baseUrl] = useState(loadBaseUrl);
  const [path, setPath] = useState(""); // 今いるフォルダ（ルートは空文字）
  const [listing, setListing] = useState<FolderListing | null>(null);
  const [error, setError] = useState<string | null>(null); // 一覧の読み込みエラー
  const [notice, setNotice] = useState<Notice | null>(null); // 登録などの結果
  const [busy, setBusy] = useState(false); // 通信中（二重操作を防ぐ）
  const [reload, setReload] = useState(0); // 増えると、一覧を読み直す
  const [registered, setRegistered] = useState<Set<string>>(new Set()); // この画面で登録したファイル（パス）
  const { reload: reloadLibrary } = useLibrary(); // 登録・アップロードのあと、ライブラリに新しい曲を出す
  const fileInput = useRef<HTMLInputElement>(null); // ブラウザ版のファイル選択
  const [chosen, setChosen] = useState<File[] | null>(null); // 送る前の確認を待っている曲（ブラウザ版）

  // 接続先か場所が変わったら、フォルダの中身を読み直す
  useEffect(() => {
    if (!baseUrl) return;
    let cancelled = false;
    setError(null);
    setListing(null);
    listFolder(baseUrl, path)
      .then((result) => {
        if (!cancelled) setListing(result);
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setListing(null);
          setError(String(e));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [baseUrl, path, reload]);

  // 操作の結果は、少しすると消す（アップロードの途中経過は、終わるまで出しておく）
  useEffect(() => {
    if (!notice || busy) return;
    const timer = window.setTimeout(() => setNotice(null), NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [notice, busy]);

  // 端末の音声ファイルを選んで、今のフォルダにアップロードする（音楽フォルダに保存して登録する）
  async function uploadHere() {
    if (busy) return;
    // ブラウザ版は、ブラウザのファイル選択を開く（選んだあと、確認してから送る）
    if (IS_PWA) {
      fileInput.current?.click();
      return;
    }
    const picked = await open({ multiple: true, filters: [{ name: t("dsync.audioFilter"), extensions: AUDIO_EXTENSIONS }] });
    if (picked === null) return;
    const files = Array.isArray(picked) ? picked : [picked];
    await uploadAll(files.map((file) => ({ name: file, send: () => uploadFile(baseUrl, path, file) })));
  }

  // 今いるフォルダに、1 曲ずつ送る（音楽フォルダの直下にいるときは、サーバーがアーティスト／アルバムに分ける）
  async function uploadAll(files: { name: string; send: () => Promise<unknown> }[]) {
    setBusy(true);
    setNotice(null);
    const failed: string[] = [];
    for (const [i, file] of files.entries()) {
      setNotice({ text: t("qd.uploading", { i: i + 1, n: files.length }) });
      try {
        await file.send();
      } catch (e) {
        failed.push(`${file.name}：${String(e)}`);
      }
    }
    setNotice({
      text:
        failed.length === 0
          ? t("qd.uploaded", { count: files.length })
          : t("qd.savedSome", { count: files.length - failed.length, failed: failed.join("/") }),
    });
    setBusy(false);
    setReload((r) => r + 1); // 新しいファイルを一覧に出すため、読み直す
    // アップロードした曲はサーバーに登録されるので、ライブラリにも出す
    if (failed.length < files.length) reloadLibrary();
  }

  // フォルダの中の音声をまとめて取り込む（進みは「取り込み状況」の画面で見られる）
  async function importFolder(target: string, rescan = false) {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const job = await startImportJob(baseUrl, target, rescan);
      onJobStarted?.(job);
      setNotice({ text: t(rescan ? "qd.rescanStarted" : "qd.jobStarted", { path: job.source_path || t("job.wholeDrive") }), toJobs: true });
    } catch (e) {
      setNotice({ text: t(rescan ? "lib.rereadFailed" : "dsync.importFailed", { error: describeError(String(e)) }) });
    } finally {
      setBusy(false);
    }
  }

  // 音声ファイルをライブラリに登録する
  async function register(name: string) {
    if (busy) return;
    const target = joinPath(path, name);
    setBusy(true);
    setNotice(null);
    try {
      const track = await registerTrack(baseUrl, target);
      setRegistered((s) => new Set(s).add(target));
      setNotice({ text: t("qd.registered", { title: track.title ?? name }) });
      reloadLibrary();
    } catch (e) {
      setNotice({ text: t("qd.registerFailed", { error: describeError(String(e)) }) });
    } finally {
      setBusy(false);
    }
  }

  if (!baseUrl) {
    return (
      <section className="screen qi-browser">
        <ServerConnectionRequired message={t("qd.needServer")} onOpenSettings={onOpenSettings} />
      </section>
    );
  }

  const crumbs = breadcrumbs(path);
  const folderName = crumbs[crumbs.length - 1].label;

  return (
    <section className="screen qi-browser">
      {/* ===== 上：今いる場所と、この場所への操作 ===== */}
      <div className="qi-bar">
        <nav className="qi-crumbs" aria-label={t("qd.currentFolder")}>
          {crumbs.map((crumb, i) => {
            const last = i === crumbs.length - 1;
            return (
              <span key={crumb.path} className="qi-crumb-wrap">
                {i > 0 && <ChevronRightIcon className="qi-sep" />}
                <button
                  type="button"
                  className={last ? "qi-crumb here" : "qi-crumb"}
                  aria-current={last ? "location" : undefined}
                  disabled={last}
                  onClick={() => setPath(crumb.path)}
                >
                  {crumb.path === "" ? t("qd.root") : crumb.label}
                </button>
              </span>
            );
          })}
        </nav>
        <div className="qi-bar-actions">
          <button type="button" className="btn" disabled={busy} onClick={uploadHere}>
            <UploadIcon />
            {t("qd.upload")}
          </button>
          {IS_PWA && (
            <input ref={fileInput} type="file" hidden multiple accept={["audio/*", ...AUDIO_EXTENSIONS.map((e) => `.${e}`)].join(",")}
              onChange={(event) => {
                const files = Array.from(event.target.files ?? []).filter(isAddable);
                event.target.value = ""; // 同じファイルを、もう一度選べるようにする
                if (files.length) setChosen(files);
                else setNotice({ text: t("add.none") });
              }} />
          )}
          <button type="button" className="btn" disabled={busy || !listing} onClick={() => importFolder(path, true)}>
            {t("qd.rescanFolder", { folder: path ? folderName : t("job.wholeDrive") })}
          </button>
          {/* ルートをまるごと取り込むのは量が多すぎるので、フォルダの中に入ってからにする */}
          {path && (
            <button type="button" className="btn primary" disabled={busy} onClick={() => importFolder(path)}>
              <ImportIcon />
              {t("qd.importFolder", { folder: folderName })}
            </button>
          )}
        </div>
      </div>

      {chosen && (
        <ConfirmDialog
          title={t("add.confirmUploadTitle", { count: chosen.length })}
          message={t("add.confirmUploadMsg")}
          confirmLabel={t("add.upload")}
          tone="primary"
          onConfirm={() => {
            const files = chosen;
            setChosen(null);
            void uploadAll(files.map((file) => ({ name: file.name, send: () => uploadWebFile(path, file) })));
          }}
          onCancel={() => setChosen(null)}
        />
      )}

      {error && isConnectionError(error) && (
        <ServerUnreachable
          baseUrl={baseUrl}
          error={error}
          busy={false}
          onRetry={() => setReload((r) => r + 1)}
          onOpenSettings={onOpenSettings}
        />
      )}
      {error && !isConnectionError(error) && (
        <div className="banner danger" role="alert">
          <WarningIcon />
          <span>{t("qd.folderFailed", { error })}</span>
        </div>
      )}

      {/* ===== 一覧 ===== */}
      {listing === null && !error && <div className="qi-loading">{t("lib.loading")}</div>}

      {listing && listing.entries.length === 0 && (
        <div className="empty">
          <div className="empty-icon">
            <FolderIcon />
          </div>
          <h2>{t("qd.emptyFolder")}</h2>
          <p>{t("qd.emptyFolderNote")}</p>
        </div>
      )}

      {listing && listing.entries.length > 0 && (
        <ul className="qi-list">
          {listing.entries.map((entry) => {
            const full = joinPath(path, entry.name);
            if (entry.kind === "folder") {
              return (
                <li key={entry.name} className="qi-item">
                  <button type="button" className="qi-open" onClick={() => setPath(full)}>
                    <FolderIcon className="qi-icon folder" />
                    <span className="qi-name">{entry.name}</span>
                  </button>
                  <span className="qi-size" />
                  <span className="qi-act">
                    <button type="button" className="btn" disabled={busy} onClick={() => importFolder(full)}>
                      {t("qd.import")}
                    </button>
                  </span>
                </li>
              );
            }
            const audio = isAudioFile(entry.name);
            const done = registered.has(full);
            return (
              <li key={entry.name} className={audio ? "qi-item" : "qi-item other"}>
                <span className="qi-open static">
                  {audio ? <NoteIcon className="qi-icon audio" /> : <FileIcon className="qi-icon" />}
                  <span className="qi-name">{entry.name}</span>
                </span>
                <span className="qi-size">{formatSize(entry.size)}</span>
                <span className={done ? "qi-act shown" : "qi-act"}>
                  {done ? (
                    <span className="qi-done">
                      <CheckIcon />
                      {t("qd.registeredBadge")}
                    </span>
                  ) : (
                    audio && (
                      <button type="button" className="btn" disabled={busy} onClick={() => register(entry.name)}>
                        {t("qd.register")}
                      </button>
                    )
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {listing && listing.entries.length > 0 && (
        <div className="qi-foot">
          {t("qd.counts", { folders: listing.entries.filter((e) => e.kind === "folder").length, files: listing.entries.filter((e) => e.kind === "file").length })}
        </div>
      )}

      {/* 操作の結果（少しすると消える） */}
      {notice && (
        <div className="toast" role="status">
          {notice.text}
          {notice.toJobs && (
            <button type="button" className="link" onClick={onOpenJobs}>
              {t("qd.viewJobs")}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
