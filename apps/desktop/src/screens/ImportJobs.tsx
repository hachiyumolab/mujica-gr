// 取り込み状況の画面。フォルダの取り込みジョブの進み具合を見て、停止・再開・失敗分の再試行を行う。
// 作業中のジョブがあるあいだは、数秒ごとに一覧を読み直す。
import { useCallback, useEffect, useState } from "react";
import "./ImportJobs.css";
import { importJobAction, listImportJobs, type ImportJob } from "../qiDrive/client";
import { loadBaseUrl } from "../qiDrive/settings";
import { canCancel, canResume, canRetryFailures, isActive, progressText, statusLabel } from "./jobs";

const POLL_MS = 3000; // 作業中のジョブがあるときの読み直しの間隔

type Props = {
  onOpenSettings: () => void; // 接続先が無いときに「設定を開く」で移る
  onOpenQiDrive: () => void; // 取り込みが無いときに「Qi Drive を開く」で移る
};

// 空の状態に出すアイコン（ナビの「取り込み状況」と同じ形）
const JobsIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 3v12" />
    <path d="M7 10l5 5 5-5" />
    <path d="M5 21h14" />
  </svg>
);

export function ImportJobs({ onOpenSettings, onOpenQiDrive }: Props) {
  const [baseUrl] = useState(loadBaseUrl); // Mujica API の接続先
  const [jobs, setJobs] = useState<ImportJob[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null); // 操作中のジョブ

  const load = useCallback(async () => {
    try {
      setJobs(await listImportJobs(baseUrl));
      setError(null);
    } catch (e) {
      setError(String(e));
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

  async function act(job: ImportJob, action: "cancel" | "resume" | "retry-failures") {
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
            <JobsIcon />
          </div>
          <h2>接続先が未設定です</h2>
          <p>フォルダの取り込みはサーバーで行います。設定で接続先を入れると、ここで進み具合を見られます（デモでは使えません）。</p>
          <button type="button" className="btn primary" onClick={onOpenSettings}>
            設定を開く
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="screen jobs">
      {error && <p className="jobs-error" role="alert">{error}</p>}
      {jobs.length === 0 && !error && (
        <div className="empty">
          <div className="empty-icon">
            <JobsIcon />
          </div>
          <h2>取り込みはまだありません</h2>
          <p>Qi Drive の画面でフォルダを選ぶと、中の曲をまとめて取り込めます。</p>
          <button type="button" className="btn primary" onClick={onOpenQiDrive}>
            Qi Drive を開く
          </button>
        </div>
      )}
      <ul className="jobs-list">
        {jobs.map((job) => (
          <li key={job.id} className="jobs-item">
            <div className="jobs-head">
              <span className="jobs-path">{job.source_path || "（ルート）"}</span>
              <span className={`jobs-status s-${job.status}`}>{statusLabel(job.status)}</span>
            </div>
            <div className="jobs-progress">
              <div className="jobs-bar" aria-hidden="true">
                <div className="jobs-bar-fill" style={{ width: `${job.total > 0 ? (job.processed / job.total) * 100 : 0}%` }} />
              </div>
              <span className="jobs-count">{progressText(job)}</span>
            </div>
            {job.error && <p className="jobs-error">{job.error}</p>}
            <div className="jobs-actions">
              {canCancel(job.status) && (
                <button type="button" className="jobs-btn" disabled={busyId !== null} onClick={() => act(job, "cancel")}>
                  停止
                </button>
              )}
              {canResume(job.status) && (
                <button type="button" className="jobs-btn" disabled={busyId !== null} onClick={() => act(job, "resume")}>
                  再開
                </button>
              )}
              {canRetryFailures(job) && (
                <button
                  type="button"
                  className="jobs-btn"
                  disabled={busyId !== null}
                  onClick={() => act(job, "retry-failures")}
                >
                  失敗分を再試行
                </button>
              )}
            </div>
            {job.failures.length > 0 && (
              <details className="jobs-failures">
                <summary>
                  失敗した項目（{job.failures.length}件{job.failures_truncated ? " 以上" : ""}）
                </summary>
                <ul>
                  {job.failures.map((f, i) => (
                    <li key={`${f.path}-${i}`}>
                      <span className="jobs-fail-path">{f.path}</span>
                      <span className="jobs-fail-msg">{f.message}</span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
