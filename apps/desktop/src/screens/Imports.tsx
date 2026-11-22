import { useEffect, useRef, useState } from "react";
import { listImportJobs, messageFor, readImportJob, updateImportJob } from "../mujica";
import type { ImportJob, ImportJobStatus, JobAction } from "../mujica";

type Props = {
  url: string;
  startedJob?: ImportJob;
  onBrowse: () => void;
  onLibrary: () => void;
};

function isActive(job: ImportJob) {
  return job.status === "queued" || job.status === "running" || job.status === "cancelling";
}

function canResume(job: ImportJob) {
  return job.status === "cancelled" || job.status === "interrupted" || job.status === "failed";
}

const statusLabels: Record<ImportJobStatus, string> = {
  queued: "開始待ち",
  running: "取り込み中",
  cancelling: "停止待ち",
  cancelled: "停止済み",
  completed: "完了",
  failed: "取り込み失敗",
  interrupted: "中断",
};

function statusLabel(job: ImportJob) {
  if (job.status === "completed" && job.failed > 0) return "完了（失敗あり）";
  return statusLabels[job.status] ?? "不明";
}

function withJob(jobs: ImportJob[], job: ImportJob) {
  if (!jobs.some((entry) => entry.id === job.id)) return [job, ...jobs];
  return jobs.map((entry) => entry.id === job.id ? job : entry);
}

function formatTimestamp(timestamp: string) {
  // サーバーが返す SQLite の日時は UTC。端末のタイムゾーンで表示する。
  const date = new Date(timestamp.replace(" ", "T") + "Z");
  if (Number.isNaN(date.getTime())) return timestamp;
  return new Intl.DateTimeFormat("ja-JP", { dateStyle: "short", timeStyle: "short" }).format(date);
}

export function Imports({ url, startedJob, onBrowse, onLibrary }: Props) {
  const [jobs, setJobs] = useState<ImportJob[] | undefined>(() => startedJob ? [startedJob] : undefined);
  const [refresh, setRefresh] = useState(0);
  const [readError, setReadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [pending, setPending] = useState<{ id: string; action: JobAction }>();
  const mutationRunning = useRef(false);
  const generation = useRef(0);
  const activeJob = jobs?.find(isActive);

  useEffect(() => {
    if (pending) return;
    const current = ++generation.current;
    let timer: number | undefined;

    // 実行中は対象1件だけを取得する。履歴は低い頻度で読み直し、別の端末での開始も拾う。
    async function poll(activeId?: string) {
      let nextId: string | undefined;
      let delay = 12000;
      try {
        if (activeId) {
          const job = await readImportJob(url, activeId);
          if (current !== generation.current) return;
          setJobs((previous) => withJob(previous ?? [], job));
          if (isActive(job)) nextId = job.id;
        } else {
          const latest = await listImportJobs(url);
          if (current !== generation.current) return;
          setJobs(latest);
          nextId = latest.find(isActive)?.id;
        }
        setReadError("");
        if (nextId) delay = 1500;
      } catch (error) {
        if (current !== generation.current) return;
        setReadError(messageFor(error));
        // 詳細が取得できないときは、次の読み込みを一覧からやり直す。
        delay = 5000;
      }
      timer = window.setTimeout(() => void poll(nextId), delay);
    }

    void poll();
    return () => {
      generation.current++;
      window.clearTimeout(timer);
    };
  }, [url, pending, refresh]);

  function reload() {
    generation.current++;
    setRefresh((value) => value + 1);
  }

  async function perform(job: ImportJob, action: JobAction) {
    if (mutationRunning.current) return;
    mutationRunning.current = true;
    // 操作開始前に発行した読み取りが、操作結果より後に反映されることを防ぐ。
    generation.current++;
    setPending({ id: job.id, action });
    setActionError("");
    try {
      const updated = await updateImportJob(url, job.id, action);
      setJobs((previous) => withJob(previous ?? [], updated));
    } catch (error) {
      setActionError(messageFor(error));
    } finally {
      mutationRunning.current = false;
      setPending(undefined);
      reload();
    }
  }

  if (!jobs && !readError) {
    return <p className="inline-message" role="status">取り込み状況を読み込み中…</p>;
  }

  const visibleJobs = activeJob && jobs
    ? [activeJob, ...jobs.filter((job) => job.id !== activeJob.id)]
    : jobs ?? [];

  return (
    <section className="screen imports-screen">
      <div className="source-toolbar">
        <div className="source-actions">
          <button className="secondary-button" disabled={!!pending} onClick={reload}>更新</button>
          <button className="secondary-button" onClick={onLibrary}>ライブラリへ</button>
        </div>
        <button className="primary-button" onClick={onBrowse}>Qi Driveを開く</button>
      </div>

      {readError && <p className="error import-feedback" role="alert">最新の状況を取得できません。{readError}</p>}
      {actionError && <p className="error import-feedback" role="alert">{actionError}</p>}
      {jobs?.length === 0 && (
        <div className="card message-card">
          <p>取り込み履歴はありません。</p>
          <p className="muted">Qi Driveでフォルダを開き、「このフォルダを取り込む」を選んでください。</p>
        </div>
      )}

      {visibleJobs.map((job) => {
        const active = isActive(job);
        const otherActive = !!activeJob && activeJob.id !== job.id;
        const mayResume = canResume(job);
        const mayRetry = job.failed > 0 && (mayResume || job.status === "completed");
        const canCancel = job.status === "queued" || job.status === "running";
        const isPending = pending?.id === job.id;
        return (
          <article className="card import-card" key={job.id} aria-busy={isPending}>
            <div className="import-card-heading">
              <div>
                <h2 className="import-path">{job.source_path || "Qi Driveのルート"}</h2>
                <small className="muted">{formatTimestamp(job.created_at)}</small>
              </div>
              <span className={active ? "pill import-active" : "pill"}>{statusLabel(job)}</span>
            </div>

            {active && (
              <progress
                className="import-progress"
                aria-label={`${job.source_path || "Qi Drive"}の取り込み進捗`}
                max={job.total || 1}
                value={job.total > 0 ? job.processed : undefined}
              />
            )}
            {job.total === 0 && active ? (
              <p className="muted">{job.status === "cancelling" ? "処理が止まるまでお待ちください。" : "対象の音声ファイルを確認中…"}</p>
            ) : (
              <ul className="import-counts" aria-label="取り込み結果">
                <li>処理 <strong className="tabular">{job.processed} / {job.total}</strong></li>
                <li>登録・更新 <strong className="tabular">{job.imported}</strong></li>
                <li className={job.failed ? "error" : undefined}>失敗 <strong className="tabular">{job.failed}</strong></li>
                {job.skipped_links > 0 && <li>対象外のリンク <strong className="tabular">{job.skipped_links}</strong></li>}
              </ul>
            )}
            {job.status === "cancelling" && job.total > 0 && <p className="muted">処理中の曲を終えてから停止します。</p>}
            {job.status === "completed" && job.total === 0 && <p className="muted">対象の音声ファイルはありませんでした。</p>}
            {job.error && <p className="error">{job.error}</p>}

            {job.failures.length > 0 && (
              <details className="import-failures">
                <summary>失敗したファイル（{job.failed}件）</summary>
                {job.failures_truncated && <p className="muted">先頭の{job.failures.length}件を表示しています。</p>}
                <ul>
                  {job.failures.map((failure, index) => (
                    <li key={`${failure.path}-${index}`}>
                      <strong className="import-path">{failure.path}</strong>
                      <span className="muted">{failure.message}</span>
                    </li>
                  ))}
                </ul>
              </details>
            )}

            {(canCancel || mayResume || mayRetry) && (
              <div className="source-actions import-actions">
                {canCancel && (
                  <button className="secondary-button" disabled={!!pending} onClick={() => void perform(job, "cancel")}>
                    {isPending && pending.action === "cancel" ? "停止を要求中…" : "取り込みを停止"}
                  </button>
                )}
                {mayResume && (
                  <button className="secondary-button" disabled={!!pending || otherActive} onClick={() => void perform(job, "resume")}>
                    {isPending && pending.action === "resume" ? "再開中…" : "残りを再開"}
                  </button>
                )}
                {mayRetry && (
                  <button className="secondary-button" disabled={!!pending || otherActive} onClick={() => void perform(job, "retry_failures")}>
                    {isPending && pending.action === "retry_failures" ? "再試行中…" : job.processed < job.total ? "失敗分も含めて再開" : "失敗分を再試行"}
                  </button>
                )}
              </div>
            )}
          </article>
        );
      })}
    </section>
  );
}
