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

const START_TIMEOUT_MS = 8000; // 流し始めてから鳴り出すまで待つ上限。読み込んだデータが捨てられていると、成功も失敗もせずに待ち続けるため

const SILENCE_TIMEOUT_MS = 4000; // 無音の長さを調べるのを待つ上限。過ぎたら、先頭から流す

// 出だしを飛ばすのは、ほぼ無音の部分だけ：−60 dBFS より小さく、曲の代表音量より 45 dB 以上小さいところ。
// 曲のつなぎ（AutoMix）が使う headSilence は、静かに伸びる前奏まで飛ばすことがあるので、ここでは使わない
const SILENT_DBFS = -60;
const SILENT_BELOW_LEVEL_DB = 45;

type Loudness = { levelDb: number; motion: { stepSeconds: number; level: ArrayLike<number> } };
type ProfileLoader = (src: string, durationSec: number, signal: AbortSignal) => Promise<Loudness | null>;

/** 出だしの、ほぼ無音の長さ（秒）。解析結果の音量の推移（代表音量を基準に圧縮した値）から、区切りごとの dBFS を逆算する */
export function nearSilentHead({ levelDb, motion }: Loudness): number {
  const threshold = Math.min(SILENT_DBFS, levelDb - SILENT_BELOW_LEVEL_DB);
  const referenceDb = Math.max(-40, levelDb); // 解析側は、基準の音量に −40 dB の下限を置いている
  for (let i = 0; i < motion.level.length; i += 1) {
    const value = Math.min(motion.level[i], 0.999);
    if (value > 0 && referenceDb + 20 * Math.log10((0.8 * value) / (1 - value)) >= threshold) return i * motion.stepSeconds;
  }
  return 0;
}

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
  return Math.max(0, Math.min(introStart(profile ? nearSilentHead(profile) : 0), durationSec - limitSec));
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
        const settle = (ok: boolean) => {
          window.clearTimeout(timer);
          audio.removeEventListener("playing", onPlaying);
          resolve(ok);
        };
        const onPlaying = () => settle(true);
        // 鳴り出さないまま時間が過ぎたら、失敗にする（呼んだ側で読み込み直す。クイズが「読み込み中」のまま止まらないように）
        const timer = window.setTimeout(() => {
          audio.pause();
          settle(false);
        }, START_TIMEOUT_MS);
        audio.addEventListener("playing", onPlaying);
        audio.play().catch(() => settle(false));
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

const PROBE_TIMEOUT_MS = 4000;

/** 曲を読めない原因が、サーバーにつながらないことか。端末の中のファイルや、サーバーが「無い」などと返した曲は false */
export async function isServerUnreachable(src: string, fetcher: typeof fetch = fetch, timeoutMs = PROBE_TIMEOUT_MS): Promise<boolean> {
  let url: URL;
  try {
    url = new URL(src, globalThis.location?.href);
  } catch {
    return false;
  }
  if (!/^https?:$/.test(url.protocol) || url.hostname === "asset.localhost") return false;
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeoutMs);
  try {
    const response = await fetcher(url.href, { method: "HEAD", cache: "no-store", signal: abort.signal });
    return response.status >= 502 && response.status <= 504; // 手前の中継が、サーバーに届かないと返した
  } catch {
    return true;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 問題の音を鳴らし始める。失敗したら、読み込み直してもう一度だけ試す（先読みしたときだけ切れていた、ということがある）。
 * それでも鳴らなければ、サーバーにつながらない（offline）のか、その曲が読めない（unplayable）のかを返す
 */
export async function startClip(clip: Clip | undefined, renew: () => Clip | undefined, unreachable: () => Promise<boolean>): Promise<"playing" | "offline" | "unplayable"> {
  const play = async (target: Clip | undefined) => (target ? (await target.ready) && (await target.start()) : false);
  if (await play(clip)) return "playing";
  if (await play(renew())) return "playing";
  return (await unreachable()) ? "offline" : "unplayable";
}
