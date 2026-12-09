// 取り込みジョブの状態から、表示と操作の可否を決める小さな関数。
import type { ImportJob } from "../qiDrive/client";
import { t } from "../i18n";

// 状態の表示名。
export function statusLabel(status: ImportJob["status"]): string {
  return t(`job.${status}`);
}

// 作業中か（一覧を定期的に読み直す対象）。
export function isActive(status: ImportJob["status"]): boolean {
  return status === "queued" || status === "running" || status === "cancelling";
}

// 停止できるのは、待機中か取り込み中のときだけ。
export function canCancel(status: ImportJob["status"]): boolean {
  return status === "queued" || status === "running";
}

// 再開できるのは、停止・中断・失敗のとき。
export function canResume(status: ImportJob["status"]): boolean {
  return status === "cancelled" || status === "interrupted" || status === "failed";
}

// 失敗分を再試行できるのは、作業中でなく、失敗が 1 件以上あるとき。
export function canRetryFailures(job: Pick<ImportJob, "status" | "failed">): boolean {
  return job.failed > 0 && !isActive(job.status);
}

// 進み具合の文（例：「120 / 300 件（成功 118・失敗 2）」）。
export function progressText(job: Pick<ImportJob, "processed" | "total" | "imported" | "failed">): string {
  return t("job.progress", { processed: job.processed, total: job.total, imported: job.imported, failed: job.failed });
}

// 進み具合の割合（0〜1）。完了なら 1、件数がまだ分からない（total が 0）なら 0。
export function progressRatio(job: Pick<ImportJob, "status" | "processed" | "total">): number {
  if (job.status === "completed") return 1;
  if (job.total <= 0) return 0;
  return Math.min(1, Math.max(0, job.processed / job.total));
}

// ジョブの対象の表示名。空（音楽フォルダの直下）は「音楽フォルダ全体」。
export function jobTarget(sourcePath: string, rescan = false): string {
  const folder = sourcePath || t("job.wholeDrive");
  return rescan ? t("qd.rescanFolder", { folder }) : folder;
}

// 開始時刻の表示（例：「11/25 12:05」）。今年でなければ年も付ける。読めない値は空文字。
export function formatJobTime(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  const day = `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return d.getFullYear() === now.getFullYear() ? day : `${d.getFullYear()}/${day}`;
}
