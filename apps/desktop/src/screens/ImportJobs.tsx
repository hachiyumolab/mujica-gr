// 取り込み状況の画面。フォルダの取り込みジョブの進み具合を見て、停止・再開・失敗分の再試行を行う。
// 作業中のジョブがあるあいだは、数秒ごとに一覧を読み直す。
// 並び：上に「作業中」、下に「履歴」（終わったもの・止めたもの）。
import { useCallback, useEffect, useRef, useState } from "react";
import "./ImportJobs.css";
import { importJobAction, listImportJobs, type ImportJob } from "../qiDrive/client";
import { loadBaseUrl } from "../qiDrive/settings";
import { isConnectionError } from "../qiDrive/errors";
import { ServerUnreachable } from "./ServerUnreachable";
import {
  canCancel,
  canResume,
  canRetryFailures,
  formatJobTime,
  isActive,
  jobTarget,
  progressRatio,
  progressText,
  statusLabel,
} from "./jobs";
import { ImportIcon, WarningIcon } from "../icons";
import { useLibrary } from "./library/LibraryContext";

const POLL_MS = 3000; // 作業中のジョブがあるときの読み直しの間隔

type Props = {
  onOpenSettings: () => void; // 接続先が無いときに「接続」へ移る
  onOpenQiDrive: () => void; // 取り込みが無いときに「Qi Drive から追加」へ移る
};

// ジョブへの操作（停止・再開・失敗分の再試行）
type Action = "cancel" | "resume" | "retry-failures";

// ジョブ 1 件分の行。
// 画面の部品の外に置く（中で定義すると、読み直しのたびに作り直されて「失敗した項目」の開閉が戻ってしまう）
function JobRow({ job, busy, onAct }: { job: ImportJob; busy: boolean; onAct: (job: ImportJob, action: Action) => void }) {
  const ratio = progressRatio(job);
  const started = formatJobTime(job.created_at);
  return (
    <li className={`job s-${job.status}`}>
      <div className="job-main">
        <div className="job-head">
          <span className="job-path" title={jobTarget(job.source_path)}>
            {jobTarget(job.source_path)}
          </span>
          <span className={`job-status s-${job.status}`}>{statusLabel(job.status)}</span>
          {/* 操作は見出しの右端に置き、進み具合のバーはどの行も全幅にそろえる */}
          <div className="job-actions">
            {canCancel(job.status) && (
              <button type="button" className="btn" disabled={busy} onClick={() => onAct(job, "cancel")}>
                停止
              </button>
            )}
            {canResume(job.status) && (
              <button type="button" className="btn primary" disabled={busy} onClick={() => onAct(job, "resume")}>
                再開
              </button>
            )}
            {canRetryFailures(job) && (
              <button type="button" className="btn" disabled={busy} onClick={() => onAct(job, "retry-failures")}>
                失敗分を再試行
              </button>
            )}
          </div>
        </div>
        <div className="job-bar" aria-hidden="true">
          <div className="job-bar-fill" style={{ width: `${ratio * 100}%` }} />
        </div>
        <div className="job-meta">
          {job.total > 0 ? progressText(job) : "件数を数えています…"}
          {started && ` ・ ${started} 開始`}
          {job.skipped_links > 0 && ` ・ リンクを ${job.skipped_links} 件とばしました`}
        </div>
        {job.error && (
          <div className="job-error">
            <WarningIcon />
            {job.error}
          </div>
        )}
        {job.failures.length > 0 && (
          <details className="job-failures">
            <summary>
              失敗した項目（{job.failures.length} 件{job.failures_truncated ? " 以上" : ""}）
            </summary>
            <ul>
              {job.failures.map((f, i) => (
                <li key={`${f.path}-${i}`}>
                  <span className="job-fail-path">{f.path}</span>
                  <span className="job-fail-msg">{f.message}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </li>
  );
}

export function ImportJobs({ onOpenSettings, onOpenQiDrive }: Props) {
  const [baseUrl] = useState(loadBaseUrl); // Mujica API の接続先
  const { reload: reloadLibrary } = useLibrary();
  const [jobs, setJobs] = useState<ImportJob[]>([]);
  const [loaded, setLoaded] = useState(false); // 一度でも読めたか（読む前に「まだありません」を出さない）
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null); // 操作中のジョブ

  const load = useCallback(async () => {
    try {
      setJobs(await listImportJobs(baseUrl));
      setError(null);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoaded(true);
    }
  }, [baseUrl]);

  // 開いたときに一覧を読む
  useEffect(() => {
    if (baseUrl) void load();
  }, [baseUrl, load]);

  // 作業中のジョブがあるあいだは、定期的に読み直す
  const anyActive = jobs.some((j) => isActive(j.status));
  useEffect(() => {
    if (!baseUrl || !anyActive) return;
    const timer = window.setInterval(() => void load(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [baseUrl, anyActive, load]);

  // 作業中のジョブが全部終わったら、ライブラリを読み直す（取り込んだ曲が「最近追加した項目」などにすぐ出るように）
  const wasActive = useRef(false);
  useEffect(() => {
    if (wasActive.current && !anyActive) reloadLibrary();
    wasActive.current = anyActive;
  }, [anyActive, reloadLibrary]);

  async function act(job: ImportJob, action: Action) {
    if (busyId) return;
    setBusyId(job.id);
    setError(null);
    try {
      await importJobAction(baseUrl, job.id, action);
      await load();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusyId(null);
    }
  }

  if (!baseUrl) {
    return (
      <section className="screen jobs">
        <div className="empty">
          <div className="empty-icon">
            <ImportIcon />
          </div>
          <h2>接続先が未設定です</h2>
          <p>フォルダの取り込みはサーバーで行います。「接続」で接続先を入れると、ここで進み具合を見られます（デモでは使えません）。</p>
          <button type="button" className="btn primary" onClick={onOpenSettings}>
            接続を設定する
          </button>
        </div>
      </section>
    );
  }

  const active = jobs.filter((j) => isActive(j.status));
  const history = jobs.filter((j) => !isActive(j.status));

  return (
    <section className="screen jobs">
      {error && isConnectionError(error) && (
        <ServerUnreachable baseUrl={baseUrl} error={error} busy={false} onRetry={() => void load()} onOpenSettings={onOpenSettings} />
      )}
      {error && !isConnectionError(error) && (
        <div className="banner danger" role="alert">
          <WarningIcon />
          <span>取り込み状況を読めませんでした：{error}</span>
        </div>
      )}

      {loaded && jobs.length === 0 && !error && (
        <div className="empty">
          <div className="empty-icon">
            <ImportIcon />
          </div>
          <h2>取り込みはまだありません</h2>
          <p>「Qi Drive から追加」でフォルダを選ぶと、中の曲をまとめて取り込めます。</p>
          <button type="button" className="btn primary" onClick={onOpenQiDrive}>
            Qi Drive から追加
          </button>
        </div>
      )}

      {active.length > 0 && (
        <div className="jobs-group">
          <h2 className="jobs-title">
            作業中 <span className="jobs-count">{active.length}</span>
          </h2>
          <ul className="jobs-list">
            {active.map((job) => (
              <JobRow key={job.id} job={job} busy={busyId !== null} onAct={act} />
            ))}
          </ul>
        </div>
      )}

      {history.length > 0 && (
        <div className="jobs-group">
          <h2 className="jobs-title">
            履歴 <span className="jobs-count">{history.length}</span>
          </h2>
          <ul className="jobs-list">
            {history.map((job) => (
              <JobRow key={job.id} job={job} busy={busyId !== null} onAct={act} />
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
