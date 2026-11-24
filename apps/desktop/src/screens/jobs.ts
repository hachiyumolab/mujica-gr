// 取り込みジョブの状態から、表示と操作の可否を決める小さな関数。
import type { ImportJob } from "../qiDrive/client";

// 状態の表示名。
export function statusLabel(status: ImportJob["status"]): string {
  const labels: Record<ImportJob["status"], string> = {
    queued: "待機中",
    running: "取り込み中",
    cancelling: "停止しています",
    cancelled: "停止しました",
    completed: "完了",
    failed: "失敗",
    interrupted: "中断",
  };
  return labels[status];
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
  return `${job.processed} / ${job.total} 件（成功 ${job.imported}・失敗 ${job.failed}）`;
}
