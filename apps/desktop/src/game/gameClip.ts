// ゲームで流す 1 問分の音。メインのプレーヤーとは別の <audio> を使う
// （再生履歴に数えない・キューや「再生中」の表示に出さない・曲名を OS に渡さない、ための決まり。docs/game-spec.md）。
// 次の問題の音は、答えている間に先に読み込んでおく（prepareClip を先に呼ぶ）。

export type Clip = {
  /** 読み込んで、開始位置へ移れたら true（読めなければ false） */
  ready: Promise<boolean>;
  /** 流し始める。音が実際に鳴り始めたら true（鳴らせなければ false） */
  start: () => Promise<boolean>;
  stop: () => void;
  dispose: () => void;
};

const LOAD_TIMEOUT_MS = 12000; // これ以上待っても読み込めない問題は、出さない

export function prepareClip(src: string, startSec: number, volume: number): Clip {
  const audio = new Audio();
  audio.preload = "auto";
  audio.volume = Math.max(0, Math.min(1, volume));
  let disposed = false;

  const ready = new Promise<boolean>((resolve) => {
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
