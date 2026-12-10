// Dpgk-Remix（拍を読んだつなぎ）の計画。2 曲の拍から、どこで・どうつなぐかを決める。
//   ・テンポが近い（4% 以内。2 倍・半分も含む）なら「拍をそろえて重ねる」：前の曲の小節の頭と、次の曲の小節の頭を合わせて、
//     小節単位で重ねる。テンポを変えずに重ねるので、拍のずれが 35 ミリ秒を超えない長さ（最大 4 小節）だけ重ねる
//   ・テンポが遠いなら「短く切り替える」：すっと終わる曲だけ。余韻が聞こえなくなった所で、次の曲のしっかり鳴り始める小節の頭へ切り替える
//   ・どちらかの拍がはっきりしない・つなぐ場所が見つからないなら null（オートミックスでつなぐ）
import type { Beat } from "./beat";
import { SHORT_RING, tailOf } from "./tail";

export const MIN_CONFIDENCE = 0.25; // これより拍がはっきりしない曲は、拍を読んでつながない
const MAX_TEMPO_GAP = 0.04; // 重ねてよいテンポの違い（割合）
const MAX_DRIFT_SECONDS = 0.035; // 重ねている間に許す、拍のずれ
const MAX_BLEND_BARS = 4;
export const CUT_SECONDS = 0.25; // 切り替えの短いフェード
const MAX_SKIP_FROM_SECONDS = 24; // 重ね始めが、前の曲の終わりより、これ以上手前になる曲は重ねない
const MAX_SKIP_TO_SECONDS = 16; // 次の曲の始まり（イントロ）を、これより長くは飛ばさない

/** 計画に使う、1 曲分の情報（秒）。audioProfile の計測結果から作る */
export type RemixSide = {
  beat: Beat | null; headSilence: number; introSec: number; outroSec: number; audibleSec: number;
  level?: ArrayLike<number>; stepSeconds?: number; // 波形の強さ（余韻の長さを測る）
};

/** つなぎ方。fromAt は前の曲の位置、toAt は次の曲の位置（どちらも小節の頭）。この 2 つが同じ瞬間になるように鳴らす */
export type RemixPlan = { kind: "blend" | "cut"; fromAt: number; toAt: number; seconds: number; bars: number; bpm: number };

/** 次の曲のテンポを何倍すると前の曲に近いか（0.5・1・2 のうち、いちばん近いもの） */
export function tempoMultiple(fromBpm: number, toBpm: number): number {
  let best = 1;
  for (const m of [0.5, 1, 2]) if (Math.abs(Math.log(toBpm * m / fromBpm)) < Math.abs(Math.log(toBpm * best / fromBpm))) best = m;
  return best;
}

export function planRemix(from: RemixSide, to: RemixSide): RemixPlan | null {
  const a = from.beat;
  const b = to.beat;
  if (!a || !b || a.confidence < MIN_CONFIDENCE || b.confidence < MIN_CONFIDENCE) return null;
  const fromBeat = 60 / a.bpm;
  const fromBar = fromBeat * 4;
  const toBar = (60 / b.bpm) * 4;
  const fromEnd = from.headSilence + from.audibleSec; // 前の曲が鳴り終わる位置
  // 次の曲の小節の頭のうち、at 以降でいちばん早いもの
  const toDownbeatAfter = (at: number) => b.head.downbeat + Math.ceil((at - b.head.downbeat - 0.03) / toBar) * toBar;
  // 前の曲の小節の頭のうち、at 以前でいちばん遅いもの
  const fromDownbeatBefore = (at: number) => a.tail.downbeat + Math.floor((at - a.tail.downbeat) / fromBar) * fromBar;

  const multiple = tempoMultiple(a.bpm, b.bpm);
  const drift = Math.abs(fromBeat - 60 / (b.bpm * multiple)); // 1 拍ごとにずれていく長さ
  if (drift / fromBeat <= MAX_TEMPO_GAP) {
    const beats = drift < 1e-6 ? Infinity : MAX_DRIFT_SECONDS / drift;
    const bars = Math.min(MAX_BLEND_BARS, Math.floor(beats / 4));
    if (bars >= 1) {
      const seconds = bars * fromBar;
      // 鳴り終わりに合わせて重ね終える小節の頭。手前に寄せると前の曲の終わりが切れるので、後ろ側の小節の頭を選ぶ
      const before = fromDownbeatBefore(fromEnd + 0.05 - seconds);
      const fromAt = before + seconds < fromEnd - 0.05 ? before + fromBar : before;
      const toAt = Math.max(0, toDownbeatAfter(to.headSilence));
      if (fromAt > 0 && fromEnd - fromAt <= MAX_SKIP_FROM_SECONDS + seconds) return { kind: "blend", fromAt, toAt, seconds, bars, bpm: a.bpm };
    }
  }
  // 短く切り替える：すっと終わる曲だけ。余韻の長い曲は、つなげないことにして、重ねて消していくオートミックスに任せる
  const tail = tailOf(from);
  const fromAt = tail.end;
  if (fromAt <= 0 || tail.ring > SHORT_RING) return null;
  const intro = to.introSec <= MAX_SKIP_TO_SECONDS ? to.headSilence + to.introSec : to.headSilence;
  const toAt = Math.max(0, toDownbeatAfter(intro));
  return { kind: "cut", fromAt, toAt, seconds: CUT_SECONDS, bars: 0, bpm: a.bpm };
}
