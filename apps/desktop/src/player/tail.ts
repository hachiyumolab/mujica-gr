// 曲の終わり方を測る。Dpgk-Remix は、前の曲の余韻が聞こえなくなるまで切り替えない。
//
// 波形の強さ（audioProfile の motion.level）は r / (0.8 + r)（r は、その曲の代表音量との振幅の比）。
// 0.25 は代表音量より約 12 dB 下（しっかり鳴っている）、0.038 は約 30 dB 下（余韻もほぼ聞こえない）。
export const LOUD_LEVEL = 0.25;
export const TAIL_LEVEL = 0.038;
/** 余韻がこれ以下の曲は「すっと終わる」。終わりを使う派手な技は、こういう曲にだけ掛ける */
export const SHORT_RING = 1.5;

export type TailSide = {
  headSilence: number;
  audibleSec: number;
  outroSec: number;
  level?: ArrayLike<number>; // stepSeconds ごとの音の強さ
  stepSeconds?: number;
};

/** end：余韻が聞こえなくなる位置。loudEnd：しっかり鳴っている最後の位置。ring：その間の、余韻の長さ（どれも秒） */
export type Tail = { end: number; loudEnd: number; ring: number };

export function tailOf(side: TailSide): Tail {
  const audibleEnd = side.headSilence + side.audibleSec;
  const { level, stepSeconds: step } = side;
  // 強さが threshold 以上の、最後の位置
  const lastAbove = (threshold: number): number | null => {
    if (!level || !step) return null;
    for (let i = Math.min(level.length - 1, Math.floor(audibleEnd / step)); i >= 0; i -= 1) {
      if (level[i] >= threshold) return Math.min(audibleEnd, (i + 1) * step);
    }
    return null;
  };
  const end = lastAbove(TAIL_LEVEL) ?? audibleEnd;
  // 波形が無いときは、消え際の長さ（outroSec）で見積もる
  const loudEnd = Math.min(end, lastAbove(LOUD_LEVEL) ?? audibleEnd - side.outroSec);
  return { end, loudEnd, ring: end - loudEnd };
}
