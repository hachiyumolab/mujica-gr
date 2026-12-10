// 曲の終わり方を測る。Dpgk-Remix は、音の大きさを見て切り替える位置を決める。
//
// 波形の強さ（audioProfile の motion.level）は r / (0.8 + r)（r は、その曲の代表音量との振幅の比）。
// 0.25 は代表音量より約 12 dB 下（しっかり鳴っている）。聞こえなくなる所は、解析が「無音」とみなす 40 dB 下（headSilence + audibleSec）。
// 約 2,500 曲を測ると、30 dB 下で切り替える場合は 27% の曲で響きが 1 秒以上残っていた。40 dB 下まで待っても、延びるのは中央値で 0.5 秒。
export const LOUD_LEVEL = 0.25;
/** 余韻がこれ以下の曲は「すっと終わる」（約半分の曲）。ループロール・インパクトと、短い切り替えは、こういう曲にだけ使う */
export const SHORT_RING = 2;

export type TailSide = {
  headSilence: number;
  audibleSec: number;
  outroSec: number;
  level?: ArrayLike<number>; // stepSeconds ごとの音の強さ
  stepSeconds?: number;
};

/** ディスクを回す・こする・止める技は、前の曲が、代表音量よりこれだけ下を切った所で掛ける（秒数ではなく、音の大きさで決める） */
export const DISC_DB = -20;
const MAX_BOOST = 3; // 技に使う音が小さいときに持ち上げる上限（約 +9.5 dB）

// 波形の強さ（r / (0.8 + r)）と、代表音量との差（dB）の行き来
const levelOf = (db: number) => { const r = 10 ** (db / 20); return r / (0.8 + r); };
const ratioOf = (level: number) => (0.8 * level) / Math.max(1e-6, 1 - level);

/**
 * end：余韻が聞こえなくなる位置。loudEnd：しっかり鳴っている最後の位置。ring：その間の、余韻の長さ。
 * hit：DISC_DB 以上で鳴っている最後の位置（ディスクの技は、ここで掛ける）
 */
export type Tail = { end: number; loudEnd: number; ring: number; hit: number };

export function tailOf(side: TailSide): Tail {
  const end = side.headSilence + side.audibleSec;
  const { level, stepSeconds: step } = side;
  // 強さが threshold 以上の、最後の位置
  const lastAbove = (threshold: number): number | null => {
    if (!level || !step) return null;
    for (let i = Math.min(level.length - 1, Math.floor(end / step)); i >= 0; i -= 1) {
      if (level[i] >= threshold) return Math.min(end, (i + 1) * step);
    }
    return null;
  };
  // 波形が無いときは、消え際の長さ（outroSec）で見積もる
  const loudEnd = lastAbove(LOUD_LEVEL) ?? end - side.outroSec;
  const hit = Math.max(loudEnd, lastAbove(levelOf(DISC_DB)) ?? loudEnd);
  return { end, loudEnd, ring: end - loudEnd, hit };
}

/** 区間（start〜end 秒）の大きさ。代表音量との振幅の比。波形が無ければ null */
function ratioBetween(side: TailSide, start: number, end: number): number | null {
  const { level, stepSeconds: step } = side;
  if (!level || !step) return null;
  const from = Math.max(0, Math.floor(start / step)), to = Math.min(level.length, Math.ceil(end / step));
  let power = 0;
  for (let i = from; i < to; i += 1) power += ratioOf(level[i]) ** 2;
  return Math.sqrt(power / Math.max(1, to - from));
}

/** 出だしが静かな曲（鳴り始めから ENTRY_SECONDS 秒が、代表音量より QUIET_ENTRY_DB 以上小さい。約 2,500 曲のうち 16%） */
export const QUIET_ENTRY_DB = -15;
const ENTRY_SECONDS = 2;
export function quietEntry(side: TailSide): boolean {
  const ratio = ratioBetween(side, side.headSilence, side.headSilence + ENTRY_SECONDS);
  return ratio !== null && ratio < 10 ** (QUIET_ENTRY_DB / 20);
}

/** 技に使う音（at の直前 window 秒）を、代表音量まで持ち上げる倍率。もとから大きければ 1 */
export function boostFor(side: TailSide, at: number, window: number): number {
  const ratio = ratioBetween(side, at - window, at);
  return ratio === null ? 1 : Math.min(MAX_BOOST, Math.max(1, 1 / Math.max(1e-6, ratio)));
}
