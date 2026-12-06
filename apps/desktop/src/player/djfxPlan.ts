// Dpgk-Remix の DJ の技を、どれを・いつ・どう掛けるか決める。
//   1. 2 曲の波形から、似合う技に絞る（急に終わる曲・だんだん消える曲・拍が読める・次の曲に盛り上がりの入りがある・勢いがある）
//   2. その中からランダムに選ぶ。直前と同じ技は出さない。大技のあとの 2 回は控えめな技にする。迷ったら控えめにする
//   3. 選んだ技の時間割（djfxEngine.ts の FxTimeline）と、前後の曲のどこで切り替えるかを決める
import type { Impact } from "./audioProfile";
import type { Beat } from "./beat";
import type { FxTimeline, Technique } from "./djfxEngine";

/** 画面や説明に出す名前 */
export const TECHNIQUE_LABELS: Record<Technique, string> = {
  buildup: "ループロール → ライザー → ドロップ",
  echoOut: "エコーアウト",
  filterSwap: "フィルタースイープ ＋ ベーススワップ",
  backspin: "バックスピン",
  brake: "ブレーキ",
  scratch: "スクラッチ",
  reverbWash: "リバーブウォッシュ",
  reverse: "リバース",
  impact: "インパクト",
};

// 派手な技。続けると特別感がなくなるので、使ったあと 2 回は控えめな技にする
const BIG = new Set<Technique>(["buildup", "backspin", "scratch", "impact", "brake"]);
const CALM: Technique[] = ["echoOut", "filterSwap", "reverbWash", "reverse"];
const BEAT_CONFIDENCE = 0.35; // 拍に合わせる技は、これより拍がはっきりしているときだけ（迷ったら使わない）
const ABRUPT_OUTRO = 1.5; // 消え際がこれより短ければ「急に終わる」
const FADING_OUTRO = 2.5; // これより長ければ「だんだん消える」
const ENERGETIC_DRIVE = 0.45; // 2 曲ともこれより勢いがあれば、バックスピン・スクラッチも候補に
const DROP_MIN = 3; // 次の曲の盛り上がりの入りは、鳴り始めから DROP_MIN〜DROP_MAX 秒のあいだにあるものだけ使う
const DROP_MAX = 24;
const DROP_STRENGTH = 0.4;
const MAX_INTRO_SKIP = 16; // 次の曲の静かな始まりを、これより長くは飛ばさない
const DEFAULT_BEAT = 0.5; // 拍が読めないときの、仮の 1 拍
const DEFAULT_LEVEL = 0.85;
// 次の曲が入ってくる側の演出の強さ（技ごと）。ここに無い技は付けない：ループロール・インパクト・フィルター・リバーブは技そのものが入り方を作る。
// バックスピン・スクラッチは、付けない作りのほうが好みだと、利用者が聴いて選んだ
const ENTRANCE: Partial<Record<Technique, number>> = { echoOut: 0.6, reverse: 0.7, brake: 0.6 };
const SKIP_ENTRANCE = 0.5;
const BUILDUP_SECONDS = 10; // ループロール→ライザー→ドロップの助走の、いちばん短い長さ
const BUILDUP_SECONDS_FREE = 10; // 拍が読めないとき

/** 助走の小節数。10 秒以上になる、いちばん短い偶数（4〜12 小節）。どのテンポでも 10〜15 秒になる */
export function buildupBars(beat: number): number {
  const bars = Math.ceil(BUILDUP_SECONDS / (4 * beat) / 2) * 2;
  return Math.max(4, Math.min(12, bars));
}

/** 計画に使う、1 曲分の情報（秒）。audioProfile の計測結果から作る */
export type FxSide = {
  beat: Beat | null;
  headSilence: number;
  introSec: number;
  outroSec: number;
  audibleSec: number;
  drive: number;
  impacts: readonly Impact[];
  duration: number;
  level?: ArrayLike<number>; // stepSeconds ごとの音の強さ（audioProfile の motion.level）
  stepSeconds?: number;
};

/** 決まったつなぎ。fromAt・toStart は曲の中の位置（秒）。timeline の時刻は切り替えの瞬間（fromAt）からの秒 */
export type FxPlan = {
  timeline: FxTimeline;
  fromAt: number; // 前の曲の、切り替えの瞬間の位置
  toStart: number; // 次の曲を鳴らし始める位置（timeline.toEntry の時刻に、ここから鳴らす）
  handoff: number; // 画面を次の曲に切り替える時刻
  release: number; // 前の曲の再生器を止めてよい時刻（これより後は、録った音と残響だけで鳴らす）
};

export type ChooseOptions = { recent: readonly Technique[]; random: () => number; level?: number };

const confident = (beat: Beat | null): beat is Beat => !!beat && beat.confidence >= BEAT_CONFIDENCE;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

// 次の曲の、盛り上がりの入り（ドロップ・サビ入り）。始まりに近すぎず、遠すぎないもの
function dropOf(to: FxSide): number | null {
  const found = to.impacts.find((impact) => impact.strength >= DROP_STRENGTH &&
    impact.time >= to.headSilence + DROP_MIN && impact.time <= to.headSilence + DROP_MAX);
  return found ? found.time : null;
}

/** 波形から、似合う技の候補を挙げる（同じ技が何度も入ると、選ばれやすくなる） */
export function candidates(from: FxSide, to: FxSide): Technique[] {
  const pool: Technique[] = [];
  const beats = confident(from.beat) && confident(to.beat);
  if (from.outroSec < ABRUPT_OUTRO) pool.push("echoOut", "brake", "reverse");
  if (from.outroSec >= FADING_OUTRO) pool.push("filterSwap", "reverbWash");
  if (beats) pool.push("buildup", "filterSwap");
  if (dropOf(to) !== null) pool.push("buildup", "impact");
  if (from.drive >= ENERGETIC_DRIVE && to.drive >= ENERGETIC_DRIVE) pool.push("backspin", "scratch");
  return pool;
}

/** 候補から 1 つ選ぶ。recent は最近使った技（新しい順） */
export function chooseTechnique(from: FxSide, to: FxSide, { recent, random }: ChooseOptions): Technique {
  let pool = candidates(from, to).filter((technique) => technique !== recent[0]);
  // 大技のあと 2 回は、控えめな技にする
  if (recent.slice(0, 2).some((technique) => BIG.has(technique))) {
    const calm = pool.filter((technique) => !BIG.has(technique));
    pool = calm;
  }
  if (pool.length === 0) {
    // どれにも当てはまらない・控えめな技しか残らないときは、終わり方で決める
    const fallback = from.outroSec >= FADING_OUTRO ? ["filterSwap", "reverbWash"] : ["echoOut", "reverse"];
    pool = (fallback as Technique[]).filter((technique) => technique !== recent[0]);
    if (pool.length === 0) pool = CALM.filter((technique) => technique !== recent[0]);
  }
  return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))];
}

/** 前の曲の小節の頭のうち、at 以前でいちばん遅いもの。拍が読めなければ at のまま */
function downbeatBefore(side: FxSide, at: number): number {
  const beat = side.beat;
  if (!confident(beat)) return at;
  const bar = (60 / beat.bpm) * 4;
  return beat.tail.downbeat + Math.floor((at - beat.tail.downbeat) / bar) * bar;
}

/** 次の曲の小節の頭のうち、at 以降でいちばん早いもの。拍が読めなければ at のまま */
function downbeatAfter(side: FxSide, at: number): number {
  const beat = side.beat;
  if (!confident(beat)) return at;
  const bar = (60 / beat.bpm) * 4;
  return Math.max(0, beat.head.downbeat + Math.ceil((at - beat.head.downbeat - 0.03) / bar) * bar);
}

// ギュイーン系（バックスピン・ブレーキ・スクラッチ・リバース）は、曲を切らずに、できるだけ最後まで引っ張ってから技を掛ける。
// 前の曲は、消えていく終わりを残す。次の曲は、曲の頭（音が鳴り始める所）から入れる。
// （「しっかり鳴っている最後」で切ると、終わりの消え際が最大 10 秒以上、次の曲の始まりが最大 16 秒、まるごと切られてしまう）
const REWIND = new Set<Technique>(["backspin", "brake", "scratch", "reverse"]);
const AUDIBLE_LEVEL = 0.25; // 「まだはっきり聞こえる」と見なす強さの下限（audioProfile の motion.level。標準の大きさのとき 0.55 前後）
const BRAKE_TAIL = 0.45; // ブレーキは、止まるまでに、切り替えのあとの音が約 0.4 秒要る（無いと、ブレーキの音が無音になる）
const LAST_MARGIN = 0.05;

/** 前の曲の、まだはっきり聞こえている最後の位置（秒）。波形が無ければ、鳴り終わる少し手前 */
function lastAudible(side: FxSide): number {
  const end = side.headSilence + side.audibleSec;
  const { level, stepSeconds: step } = side;
  if (!level || !step) return end - 0.3;
  for (let i = Math.min(level.length - 1, Math.floor(end / step)); i >= 0; i -= 1) {
    if (level[i] >= AUDIBLE_LEVEL) return Math.min(end - LAST_MARGIN, (i + 1) * step);
  }
  return end - 0.3;
}

/** 前の曲の拍のうち、at 以前でいちばん遅いもの。拍が読めなければ at のまま */
function beatBefore(side: FxSide, at: number): number {
  const beat = side.beat;
  if (!confident(beat)) return at;
  const length = 60 / beat.bpm;
  return beat.tail.offset + Math.floor((at - beat.tail.offset) / length) * length;
}

// 次の曲をいきなり鳴らす位置：at 以降の小節の頭のうち、入ってすぐの 0.75 秒が途切れずに鳴っている所。
// 曲によっては、イントロの直後に一瞬止まる（ブレイク）ので、そこへ飛び込まないようにする。4 小節先まで探す
const ENTRY_WINDOW = 0.75;
function strongEntry(to: FxSide, at: number): number {
  const first = downbeatAfter(to, at);
  const { level, stepSeconds: step } = to;
  if (!level || !step) return first;
  const gap = confident(to.beat) ? (60 / to.beat.bpm) * 4 : 0.5;
  const tries = confident(to.beat) ? 4 : 8;
  const score = (t: number) => {
    let low = Infinity;
    const begin = Math.floor(t / step);
    for (let i = begin; i < begin + Math.max(1, Math.round(ENTRY_WINDOW / step)); i += 1) low = Math.min(low, level[i] ?? 0);
    return low;
  };
  const places = Array.from({ length: tries }, (_, k) => first + k * gap).filter((t) => t < to.duration - 10);
  if (places.length === 0) return first;
  const best = Math.max(...places.map(score));
  return places.find((t) => score(t) >= best * 0.8) ?? first;
}

/** 選んだ技の時間割を作る。前の曲が短すぎるなどで掛けられなければ null */
export function planTechnique(technique: Technique, from: FxSide, to: FxSide, level = DEFAULT_LEVEL): FxPlan | null {
  const locked = confident(from.beat) && confident(to.beat);
  const beat = confident(from.beat) ? 60 / from.beat.bpm : DEFAULT_BEAT;
  const fromEnd = from.headSilence + from.audibleSec; // 前の曲が鳴り終わる位置
  const fullEnd = fromEnd - from.outroSec; // しっかり鳴らなくなる位置
  const introEnd = to.introSec <= MAX_INTRO_SKIP ? to.headSilence + to.introSec : to.headSilence;
  const drop = dropOf(to);
  const tl: FxTimeline = {
    technique, beat, beatLocked: locked, fxStart: 0, fromExit: 0.012, toEntry: 0, toFade: 0.012, end: 0,
    spin: 0, echoDelay: locked ? (beat <= 0.5 ? beat : beat / 2) : 0.375, level, entrance: ENTRANCE[technique] ?? 0,
  };
  let fromAt = downbeatBefore(from, fullEnd + 0.05);
  let toStart = strongEntry(to, introEnd);
  let handoff = 0;
  switch (technique) {
    case "filterSwap": {
      const length = clamp(from.outroSec >= FADING_OUTRO ? from.outroSec : 6, 6, 10);
      fromAt = downbeatBefore(from, fromEnd - 0.4 * length);
      tl.toEntry = -0.6 * length;
      tl.fromExit = clamp(fromEnd - fromAt, 0.5, 0.5 * length);
      toStart = Math.max(0, downbeatAfter(to, to.headSilence - tl.toEntry) + tl.toEntry);
      tl.end = tl.fromExit + 0.1;
      break;
    }
    case "reverbWash":
      fromAt = fullEnd;
      tl.fxStart = -3;
      tl.fromExit = 0.6;
      tl.toEntry = -0.3;
      tl.toFade = 3;
      toStart = Math.max(0, to.headSilence - 0.05);
      tl.end = tl.fromExit + 5;
      break;
    case "echoOut":
      // 締めは最後まで聞かせて、その最後の音をこだまさせる。前の曲は 2 拍（拍が読めなければ 0.9 秒）前から、こだまへ送り始める
      fromAt = Math.max(fullEnd, fromEnd - 0.05);
      tl.fxStart = -(locked ? 2 * beat : 0.9);
      tl.fromExit = 0.06;
      tl.toEntry = locked ? beat : 0.3;
      tl.toFade = 0.35;
      toStart = locked ? downbeatAfter(to, to.headSilence) : Math.max(0, to.headSilence - 0.05);
      handoff = tl.toEntry;
      tl.end = tl.fromExit + 4;
      break;
    case "backspin":
    case "brake":
      tl.spin = technique === "backspin" ? (locked ? clamp(2 * beat, 0.7, 1.3) : 0.9) : (locked ? clamp(2 * beat, 0.6, 1.4) : 1);
      tl.fromExit = tl.spin;
      tl.toEntry = tl.spin + (locked ? 0 : 0.1);
      handoff = tl.toEntry;
      tl.end = tl.toEntry + (technique === "backspin" ? 1.2 : 0.2);
      break;
    case "scratch":
      tl.fxStart = -(locked ? 2 * beat : 0.8);
      tl.end = 0.2;
      break;
    case "reverse":
      tl.fxStart = -(locked ? (beat <= 0.6 ? beat : beat / 2) : 0.5);
      tl.end = 0.2;
      break;
    case "buildup":
      // 助走は 10〜15 秒。拍が読めれば小節単位（4〜12 小節、偶数）にそろえる
      tl.fxStart = locked ? -buildupBars(beat) * 4 * beat : -BUILDUP_SECONDS_FREE;
      if (drop !== null) toStart = drop - 0.01;
      tl.end = 3.5;
      break;
    case "impact":
      tl.fxStart = -2 * beat;
      tl.fromExit = -0.5 * beat;
      if (drop !== null) toStart = drop - 0.01;
      tl.end = 3.5;
      break;
  }
  // ギュイーン系：前の曲は最後まで引っ張り、次の曲は頭から入れる
  if (REWIND.has(technique)) {
    const last = Math.min(lastAudible(from), from.headSilence + from.audibleSec - (technique === "brake" ? BRAKE_TAIL : LAST_MARGIN));
    fromAt = Math.max(from.headSilence + 2 + Math.abs(Math.min(tl.fxStart, tl.toEntry)), beatBefore(from, last));
    toStart = Math.max(0, to.headSilence - LAST_MARGIN);
  }
  // 前の曲：技が始まる位置が、鳴り始めより後で、切り替えが曲の終わりより前であること
  const earliest = fromAt + Math.min(tl.fxStart, tl.toEntry);
  if (earliest < from.headSilence + 2 || fromAt > from.duration - 0.05) return null;
  // 次の曲：鳴らし始める位置のあと、技が終わるまで曲が続くこと
  if (toStart < 0 || toStart + (tl.end - tl.toEntry) + 2 > to.duration) return null;
  return { timeline: tl, fromAt, toStart, handoff, release: Math.max(0, tl.fromExit) + 0.05 };
}

/** 自動のつなぎで使う技を決める。掛けられなければ、控えめな技・ほかの候補の順で試し、だめなら null */
export function planFx(from: FxSide, to: FxSide, options: ChooseOptions): FxPlan | null {
  const first = chooseTechnique(from, to, options);
  const tried = new Set<Technique>([first]);
  const plan = planTechnique(first, from, to, options.level);
  if (plan) return plan;
  for (const technique of [...CALM, ...candidates(from, to)]) {
    if (tried.has(technique) || technique === options.recent[0]) continue;
    tried.add(technique);
    const next = planTechnique(technique, from, to, options.level);
    if (next) return next;
  }
  return null;
}

// 手で「次の曲」へ進むときに使う技（待たせない、短いもの）
const SKIP_TECHNIQUES: Technique[] = ["backspin", "brake", "echoOut"];
const BACK_TECHNIQUES: Technique[] = ["backspin", "brake"];

/**
 * 手で「次の曲」へ進むときの時間割。切り替えの瞬間は「今」（at 秒後）。
 * 次の曲は toEntry の時刻から鳴らす（読み込みが遅れたら、届いた時点から）
 */
export function planSkip(options: ChooseOptions & { backward?: boolean }, beatSeconds: number | null, level = DEFAULT_LEVEL): FxTimeline {
  // 「前の曲」へ戻るときは、巻き戻しにふさわしい技（バックスピン・ブレーキ）だけ。こだまして消えるエコーアウトは、前向きの印象なので使わない
  const pool = (options.backward ? BACK_TECHNIQUES : SKIP_TECHNIQUES).filter((technique) => technique !== options.recent[0]);
  if (pool.length === 0) pool.push(...(options.backward ? BACK_TECHNIQUES : SKIP_TECHNIQUES));
  const technique = pool[Math.min(pool.length - 1, Math.floor(options.random() * pool.length))];
  const beat = beatSeconds ?? DEFAULT_BEAT;
  const tl: FxTimeline = {
    technique, beat, beatLocked: false, fxStart: 0, fromExit: 0.06, toEntry: 0.05, toFade: 0.3, end: 0,
    spin: 0, echoDelay: Math.min(0.3, beatSeconds ? (beat <= 0.5 ? beat : beat / 2) : 0.375), level,
    entrance: technique === "backspin" ? 0 : SKIP_ENTRANCE, quick: true, // 手で送るときは、こだま・余韻を短く切り上げる
  };
  if (technique === "echoOut") {
    tl.fxStart = -Math.min(beat, 0.6); // 押す直前の音をこだまさせる
    tl.end = 1.5;
  } else {
    tl.spin = technique === "backspin" ? 0.8 : 0.9;
    tl.fromExit = tl.spin;
    tl.toEntry = tl.spin;
    tl.toFade = 0.012;
    tl.end = tl.spin + (technique === "backspin" ? 1 : 0.2);
  }
  return tl;
}
