// 曲の終わり方を測る。Dpgk-Remix は、前の曲の余韻が聞こえなくなるまで切り替えない。
//
// 波形の強さ（audioProfile の motion.level）は r / (0.8 + r)（r は、その曲の代表音量との振幅の比）。
// 0.25 は代表音量より約 12 dB 下（しっかり鳴っている）。聞こえなくなる所は、解析が「無音」とみなす 40 dB 下（headSilence + audibleSec）。
// 約 2,500 曲を測ると、30 dB 下で切り替える場合は 27% の曲で響きが 1 秒以上残っていた。40 dB 下まで待っても、延びるのは中央値で 0.5 秒。
export const LOUD_LEVEL = 0.25;
/** 余韻がこれ以下の曲は「すっと終わる」（約半分の曲）。終わりを使う派手な技は、こういう曲にだけ掛ける */
export const SHORT_RING = 2;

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
  const end = side.headSilence + side.audibleSec;
  const { level, stepSeconds: step } = side;
  // 波形が無いときは、消え際の長さ（outroSec）で見積もる
  let loudEnd = end - side.outroSec;
  if (level && step) {
    for (let i = Math.min(level.length - 1, Math.floor(end / step)); i >= 0; i -= 1) {
      if (level[i] >= LOUD_LEVEL) {
        loudEnd = Math.min(end, (i + 1) * step);
        break;
      }
    }
  }
  return { end, loudEnd, ring: end - loudEnd };
}

// 技の素材（逆回転・こする音）に使う大きさ：代表音量の半分（約 6 dB 下）以上。消え始めの音を使うと、技の音が小さく聞こえる
const SOURCE_LEVEL = 0.385;
const MAX_SOURCE_BACK = 5; // 聞こえなくなる位置から、これより前は素材にしない（作業場所が録っているのは直前の 8 秒まで）

/** 技の素材にする区間（長さ window 秒）の終わり。平均してしっかりした音量で鳴っている、いちばん後ろの区間 */
export function sourceEnd(side: TailSide, window: number): number {
  const tail = tailOf(side);
  const { level, stepSeconds: step } = side;
  if (!level || !step) return tail.loudEnd;
  const size = Math.max(1, Math.round(window / step));
  for (let i = Math.min(level.length, Math.ceil(tail.loudEnd / step)); i >= size && i * step >= tail.end - MAX_SOURCE_BACK; i -= 1) {
    let sum = 0;
    for (let k = i - size; k < i; k += 1) sum += level[k];
    if (sum / size >= SOURCE_LEVEL) return Math.min(tail.loudEnd, i * step);
  }
  return tail.loudEnd;
}
