// 取り込み（フォルダの取り込みジョブ）を、画面の外から見張る。
// 取り込み中はサイドバーに進み具合を出し、終わったら知らせる（ライブラリを読み直すきっかけにも使う）。
import { useCallback, useEffect, useRef, useState } from "react";
import { listImportJobs, type ImportJob } from "../qiDrive/client";
import { isActive } from "../screens/jobs";

const ACTIVE_MS = 3000; // 取り込み中の、読み直しの間隔
const IDLE_MS = 20000; // 取り込みが無いときの、読み直しの間隔（ほかの端末で始めた取り込みにも気づけるように）

// enabled が偽（接続先が無い・つながらない）のあいだは読まない。
// onFinished は、作業中だったジョブが終わった（完了・停止・失敗）ときに 1 回ずつ呼ぶ。
export function useImportMonitor(baseUrl: string, enabled: boolean, onFinished: (job: ImportJob) => void) {
  const [jobs, setJobs] = useState<ImportJob[]>([]);
  const [tick, setTick] = useState(0); // 増えると、すぐに読み直す（取り込みを始めた直後など）
  const wasActive = useRef<Set<string> | null>(null); // 前に読んだときに作業中だったジョブ（初回は null）
  // 最初の一覧取得より早く終わったジョブでも、完了時にライブラリを更新する。
  const justStarted = useRef(new Set<string>());
  const finishedRef = useRef(onFinished);
  finishedRef.current = onFinished;

  useEffect(() => {
    if (!baseUrl || !enabled) {
      setJobs([]);
      wasActive.current = null;
      return;
    }
    let live = true;
    let timer: number | undefined;
    const load = async () => {
      let next = IDLE_MS;
      try {
        const list = await listImportJobs(baseUrl);
        if (!live) return;
        setJobs(list);
        const nowActive = new Set(list.filter((j) => isActive(j.status)).map((j) => j.id));
        // 前は作業中で、今は作業中でないジョブ＝終わった（初めて読んだときは知らせない）
        for (const job of list) {
          const startedHere = justStarted.current.delete(job.id);
          if (!nowActive.has(job.id) && (startedHere || wasActive.current?.has(job.id))) {
            finishedRef.current(job);
          }
        }
        wasActive.current = nowActive;
        if (nowActive.size > 0) next = ACTIVE_MS;
      } catch {
        // 読めなかったときは、しばらくしてからまた試す（つながらないことは別の所で知らせている）
      }
      if (live) timer = window.setTimeout(load, next);
    };
    void load();
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [baseUrl, enabled, tick]);

  const refresh = useCallback((job: ImportJob) => {
    justStarted.current.add(job.id);
    setTick((n) => n + 1);
  }, []);
  return { active: jobs.filter((j) => isActive(j.status)), refresh };
}
