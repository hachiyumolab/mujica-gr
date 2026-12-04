// 曲の分析を裏の作業員（analysis.worker.ts）に頼む窓口。
// 作業員が起動できない・壊れた・返事がないときは、今までどおり画面側で計算する（分析が止まって、つなぎが働かなくならないように）
import { measureAudio, setAnalyzer, type Analyzer, type AudioProfile } from "./audioProfile";

const TIMEOUT_MS = 30_000;

export type AnalysisWorker = Pick<Worker, "postMessage" | "terminate" | "addEventListener" | "removeEventListener">;

export function workerAnalyzer(spawn: () => AnalysisWorker, timeoutMs = TIMEOUT_MS): Analyzer {
  let worker: AnalysisWorker | null = null;
  let broken = false; // 一度壊れたら、この起動中は画面側で計算する
  let lastId = 0;
  const here: Analyzer = async (channels, sampleRate) => measureAudio(channels, sampleRate);

  return (channels, sampleRate) => {
    if (broken) return here(channels, sampleRate);
    try {
      worker ??= spawn();
    } catch {
      broken = true;
      return here(channels, sampleRate);
    }
    const current = worker;
    const id = ++lastId;
    return new Promise<AudioProfile | null>((resolve) => {
      const finish = (result: AudioProfile | null | Promise<AudioProfile | null>) => {
        clearTimeout(timer);
        current.removeEventListener("message", onMessage);
        current.removeEventListener("error", onError);
        resolve(result);
      };
      const giveUp = () => {
        broken = true;
        worker = null;
        current.terminate();
        finish(here(channels, sampleRate));
      };
      const onMessage = (event: Event) => {
        const data = (event as MessageEvent<{ id: number; profile: AudioProfile | null }>).data;
        if (data.id === id) finish(data.profile);
      };
      const onError = () => giveUp();
      const timer = setTimeout(giveUp, timeoutMs);
      current.addEventListener("message", onMessage);
      current.addEventListener("error", onError);
      // 写しを「引き渡し」で送る（中身を複写し直さない）。元は残すので、画面側で計算し直すこともできる
      const copies = channels.map((channel) => channel.slice());
      try {
        current.postMessage({ id, channels: copies, sampleRate }, copies.map((copy) => copy.buffer));
      } catch {
        giveUp();
      }
    });
  };
}

// アプリの起動時に 1 回だけ呼ぶ。Web Worker が無い環境では、何もしない（画面側で計算する）
export function installAnalysisWorker(): void {
  if (typeof Worker === "undefined") return;
  setAnalyzer(workerAnalyzer(() => new Worker(new URL("./analysis.worker.ts", import.meta.url), { type: "module" })));
}
