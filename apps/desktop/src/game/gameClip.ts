// ゲームで流す 1 問分の音。メインのプレーヤーとは別の <audio> を使う
// （再生履歴に数えない・キューや「再生中」の表示に出さない・曲名を OS に渡さない、ための決まり。docs/game-spec.md）。
// 次の問題の音は、答えている間に先に読み込んでおく（prepareClip を先に呼ぶ）。

import { loadAudioProfile } from "../player/audioProfile";
import { introStart } from "./quizCore";

export type Clip = {
  /** 読み込んで、開始位置へ移れたら true（読めなければ false） */
  ready: Promise<boolean>;
  /** 流し始める。音が実際に鳴り始めたら true（鳴らせなければ false） */
  start: () => Promise<boolean>;
  stop: () => void;
  dispose: () => void;
};

const LOAD_TIMEOUT_MS = 12000; // これ以上待っても読み込めない問題は、出さない

const SILENCE_TIMEOUT_MS = 4000; // 無音の長さを調べるのを待つ上限。過ぎたら、先頭から流す

type ProfileLoader = (src: string, durationSec: number, signal: AbortSignal) => Promise<{ headSilence: number } | null>;

/**
 * イントロクイズの開始位置（秒）：出だしの無音を飛ばした位置。解析結果（サーバーが前もって作ったもの。無ければその場で解析）を使う。
 * 時間内に分からなければ 0。飛ばしたあとに、制限時間ぶんの音が残るようにする
 */
export async function findIntroStart(src: string, durationSec: number, limitSec: number, load: ProfileLoader = loadAudioProfile, timeoutMs = SILENCE_TIMEOUT_MS): Promise<number> {
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => { abort.abort(); resolve(null); }, timeoutMs);
  });
  const profile = await Promise.race([load(src, durationSec, abort.signal).catch(() => null), timeout]);
  clearTimeout(timer);
  return Math.max(0, Math.min(introStart(profile?.headSilence), durationSec - limitSec));
}

export function prepareClip(src: string, start: number | Promise<number>, volume: number): Clip {
  const audio = new Audio();
  audio.preload = "auto";
  audio.volume = Math.max(0, Math.min(1, volume));
  let disposed = false;

  const load = (startSec: number) => new Promise<boolean>((resolve) => {
    if (disposed) return resolve(false);
    let seeked = false;
    const finish = (ok: boolean) => {
      window.clearTimeout(timer);
      audio.removeEventListener("loadedmetadata", onMeta);
      audio.removeEventListener("canplay", onCanPlay);
      audio.removeEventListener("seeked", onSeeked);
      audio.removeEventListener("error", onError);
      resolve(ok && !disposed);
    };
    const onMeta = () => {
      if (startSec > 0.05) audio.currentTime = startSec;
      else seeked = true;
    };
    const onSeeked = () => {
      seeked = true;
      if (audio.readyState >= 3) finish(true);
    };
    const onCanPlay = () => {
      if (seeked) finish(true);
    };
    const onError = () => finish(false);
    const timer = window.setTimeout(() => finish(false), LOAD_TIMEOUT_MS);
    audio.addEventListener("loadedmetadata", onMeta);
    audio.addEventListener("seeked", onSeeked);
    audio.addEventListener("canplay", onCanPlay);
    audio.addEventListener("error", onError);
    try {
      audio.src = src;
      audio.load();
    } catch {
      finish(false);
    }
  });
  // 開始位置が決まっていれば、すぐ読み込む。調べている最中なら、決まってから読み込む
  const ready = typeof start === "number" ? load(start) : start.then(load);

  return {
    ready,
    start: () =>
      new Promise<boolean>((resolve) => {
        if (disposed) return resolve(false);
        // すでに鳴っているときは「鳴り始めた」の合図がもう来ないので、そのまま成功にする
        if (!audio.paused && !audio.ended) return resolve(true);
        const onPlaying = () => {
          audio.removeEventListener("playing", onPlaying);
          resolve(true);
        };
        audio.addEventListener("playing", onPlaying);
        audio.play().catch(() => {
          audio.removeEventListener("playing", onPlaying);
          resolve(false);
        });
      }),
    stop: () => audio.pause(),
    dispose: () => {
      disposed = true;
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
    },
  };
}
