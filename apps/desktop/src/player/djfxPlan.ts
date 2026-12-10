// Dpgk-Remix の DJ の技を、どれを・いつ・どう掛けるか決める。
//   1. 2 曲の波形から、似合う技に絞る（急に終わる曲・だんだん消える曲・拍が読める・次の曲に盛り上がりの入りがある・勢いがある）
//   2. その中からランダムに選ぶ。直前と同じ技は出さない。大技のあとの 2 回は控えめな技にする。迷ったら控えめにする
//   3. 選んだ技の時間割（djfxEngine.ts の FxTimeline）と、前後の曲のどこで切り替えるかを決める
import type { Impact } from "./audioProfile";
import type { Beat } from "./beat";
import type { FxTimeline, Technique } from "./djfxEngine";
import { tempoMultiple } from "./remix";
import { SHORT_RING, boostFor, quietEntry, tailOf } from "./tail";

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
const SAFE: Technique[] = ["echoOut", "reverbWash"]; // どの 2 曲にも掛けられる、控えめな技
const BEAT_CONFIDENCE = 0.35; // 拍に合わせる技は、これより拍がはっきりしているときだけ（迷ったら使わない）
// ディスクの技を打つ瞬間を拍に寄せるのは、これ以上（外しても、ずれるのは半拍ほどなので、少し緩くてよい）
const SNAP_CONFIDENCE = 0.25;
const FADING_RING = 3; // 余韻がこれ以上なら「だんだん消える」
const MAX_TEMPO_GAP = 0.04; // フィルターで重ねてよいテンポの違い（割合。倍・半分のテンポは合わせて比べる）
// 前の曲の終わりを刻む・かぶせて落とす技は、すっと終わる曲にだけ掛ける。余韻の長い曲に掛けると、
// 聞いている途中の余韻が断ち切られて、不具合のように聞こえる
const NEEDS_SHORT_ENDING = new Set<Technique>(["buildup", "impact"]); // ディスクの技は、掛ける位置を音の大きさで決めるので、曲を選ばない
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
const ENTRANCE_SECONDS = 3; // 入りの「ドン」が鳴り終わるまで（djfxEngine と同じ長さ）
const QUICK_ENTRANCE_SECONDS = 1.1; // 手で送るときは余韻が短い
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

// ディスクの技を打つ瞬間：at（音の大きさで決めた位置）にいちばん近い、前の曲の拍の頭。earliest（しっかり鳴り終わる所）より前にはしない
function strikeAt(from: FxSide, at: number, earliest: number): number {
  const beat = from.beat;
  if (!beat || beat.confidence < SNAP_CONFIDENCE) return at;
  const length = 60 / beat.bpm;
  let near = beat.tail.offset + Math.round((at - beat.tail.offset) / length) * length;
  if (near < earliest - 0.03) near += length;
  return near;
}

// 次の曲の、盛り上がりの入り（ドロップ・サビ入り）。始まりに近すぎず、遠すぎないもの
function dropOf(to: FxSide): number | null {
  const found = to.impacts.find((impact) => impact.strength >= DROP_STRENGTH &&
    impact.time >= to.headSilence + DROP_MIN && impact.time <= to.headSilence + DROP_MAX);
  return found ? found.time : null;
}

/** 前の曲の終わり方に、その技が合うか */
function fits(technique: Technique, from: FxSide): boolean {
  // フィルターの重ねは、次の曲を前の曲の下に入れるので、だんだん消える曲にだけ。すっと終わる曲では、最後の盛り上がりにかぶさる
  if (technique === "filterSwap") return tailOf(from).ring >= FADING_RING - 1e-9;
  if (!NEEDS_SHORT_ENDING.has(technique)) return true;
  return tailOf(from).ring <= SHORT_RING + 1e-9;
}

// 2 曲のテンポが、重ねられるほど近いか
function tempoClose(from: FxSide, to: FxSide): boolean {
  if (!confident(from.beat) || !confident(to.beat)) return false;
  const matched = to.beat.bpm * tempoMultiple(from.beat.bpm, to.beat.bpm);
  return Math.abs(matched - from.beat.bpm) / from.beat.bpm <= MAX_TEMPO_GAP;
}

/**
 * 2 曲の組み合わせ（前の曲の終わり方 × 次の曲の出だしの大きさ）に合う技を挙げる。
 * 同じ技が 2 回入ると、選ばれやすくなる
 *
 * |                    | 出だしが大きい                         | 出だしが静か   |
 * | 前がすっと終わる   | ブレーキ・リバース（ノリがあれば回す・こする） | エコーアウト   |
 * | 前がだんだん消える | リバーブ（テンポが近ければフィルターも）   | リバーブ       |
 */
export function candidates(from: FxSide, to: FxSide): Technique[] {
  const pool: Technique[] = [];
  const quiet = quietEntry(to); // 静かな出だしに、派手な技で突っ込まない
  if (tailOf(from).ring >= FADING_RING) {
    pool.push("reverbWash");
    if (!quiet && tempoClose(from, to)) pool.push("filterSwap");
  } else if (quiet) {
    pool.push("echoOut");
  } else {
    pool.push("brake", "reverse");
    if (from.drive >= ENERGETIC_DRIVE && to.drive >= ENERGETIC_DRIVE) pool.push("backspin", "scratch");
  }
  // ループロールとインパクトは、次の曲を盛り上がりの入りから鳴らすので、出だしが静かでもよい
  const drop = dropOf(to);
  if (confident(from.beat) && confident(to.beat) && (drop !== null || !quiet)) pool.push("buildup");
  if (drop !== null) pool.push("buildup", "impact");
  return pool.filter((technique) => fits(technique, from));
}

/** 候補から 1 つ選ぶ。recent は最近使った技（新しい順） */
export function chooseTechnique(from: FxSide, to: FxSide, { recent, random }: ChooseOptions): Technique {
  let pool = candidates(from, to);
  // 大技のあと 2 回は、控えめな技にする
  if (recent.slice(0, 2).some((technique) => BIG.has(technique))) {
    pool = pool.filter((technique) => !BIG.has(technique));
    if (tailOf(from).ring < FADING_RING && !pool.includes("echoOut")) pool.push("echoOut");
  }
  pool = pool.filter((technique) => technique !== recent[0]);
  // 直前と同じ技しか無いときは、どの組み合わせでも邪魔にならない、こだま・残響にする
  if (pool.length === 0) pool = SAFE.filter((technique) => technique !== recent[0]);
  return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))];
}

/** 次の曲の小節の頭のうち、at 以降でいちばん早いもの。拍が読めなければ at のまま */
function downbeatAfter(side: FxSide, at: number): number {
  const beat = side.beat;
  if (!confident(beat)) return at;
  const bar = (60 / beat.bpm) * 4;
  return Math.max(0, beat.head.downbeat + Math.ceil((at - beat.head.downbeat - 0.03) / bar) * bar);
}

// ギュイーン系（バックスピン・ブレーキ・スクラッチ・リバース）。次の曲は、曲の頭（音が鳴り始める所）から入れる
// （「しっかり鳴り始める所」から入れると、次の曲の始まりが最大 16 秒、まるごと切られてしまう）
const REWIND = new Set<Technique>(["backspin", "brake", "scratch", "reverse"]);
const BRAKE_TAIL = 0.45; // ブレーキは、止まるまでに、切り替えのあとの音が約 0.4 秒要る（無いと、ブレーキの音が無音になる）
const LAST_MARGIN = 0.05;
const DISC_SOURCE = 0.5; // ディスクの技に使う音の長さの目安（持ち上げる倍率を、この区間の大きさで決める）
const SCRATCH_SOURCE = 0.2; // こするのは直前のごく短い音なので、その区間だけで決める
// こする・逆再生・インパクトは、切り替えの瞬間がファイルの終わりより後になることがある。ここまでなら許す
// （技の音は、録っておいた音から作るので、前の曲の再生器が終わっていても鳴る）
const MAX_PAST_END = 2;

/** 前の曲の拍のうち、at 以降でいちばん早いもの。拍が読めなければ at のまま */
function beatAfter(side: FxSide, at: number): number {
  const beat = side.beat;
  if (!confident(beat)) return at;
  const length = 60 / beat.bpm;
  return beat.tail.offset + Math.ceil((at - beat.tail.offset - 0.03) / length) * length;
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
  if (!fits(technique, from)) return null;
  const locked = confident(from.beat) && confident(to.beat);
  const beat = confident(from.beat) ? 60 / from.beat.bpm : DEFAULT_BEAT;
  const tail = tailOf(from); // 前の曲の終わり方（余韻が聞こえなくなる位置と、しっかり鳴っている最後の位置）
  const introEnd = to.introSec <= MAX_INTRO_SKIP ? to.headSilence + to.introSec : to.headSilence;
  const drop = dropOf(to);
  const tl: FxTimeline = {
    technique, beat, beatLocked: locked, fxStart: 0, fromExit: 0.012, toEntry: 0, toFade: 0.012, end: 0,
    spin: 0, echoDelay: locked ? (beat <= 0.5 ? beat : beat / 2) : 0.375, level, entrance: ENTRANCE[technique] ?? 0,
  };
  let fromAt = tail.end; // どの技も、余韻が聞こえなくなるまでは切り替えない（下で、技ごとに決め直す）
  let toStart = strongEntry(to, introEnd);
  let handoff = 0;
  // ディスクの技は、前の曲の拍だけを見る（次の曲は、技のあとに頭から入る）。長さも拍の数にして、次の曲がリズムの切れ目で入るようにする
  const onBeat = !!from.beat && from.beat.confidence >= SNAP_CONFIDENCE;
  const own = onBeat ? 60 / from.beat!.bpm : DEFAULT_BEAT;
  const twoBeats = 2 * own <= 1.4 ? 2 * own : own;
  if (REWIND.has(technique)) {
    tl.beat = own;
    tl.beatLocked = onBeat;
  }
  switch (technique) {
    case "filterSwap": {
      // 次の曲は、前の曲がしっかり鳴り終わってから、下に入れる。低音の入れ替えはその少し後の拍で、前の曲は余韻が消える所まで下げながら残す
      const lead = clamp(0.6 * tail.ring, 1.5, 6);
      fromAt = Math.min(beatAfter(from, tail.loudEnd + lead), tail.end - 0.5);
      tl.toEntry = tail.loudEnd - fromAt;
      tl.fromExit = tail.end - fromAt;
      toStart = Math.max(0, downbeatAfter(to, to.headSilence - tl.toEntry) + tl.toEntry);
      tl.end = Math.max(tl.fromExit, tl.beat) + 0.1;
      break;
    }
    case "reverbWash":
      // 音が鳴っているうちに残響へ送り（消えてからでは、残響に何も残らない）、DISC_DB を切るあたりから前の曲を余韻ごと溶かす
      fromAt = strikeAt(from, tail.hit, tail.loudEnd);
      tl.fxStart = -3;
      tl.fromExit = clamp(tail.end - fromAt, 0.8, 5);
      tl.toEntry = 0;
      tl.toFade = 2;
      toStart = Math.max(0, to.headSilence - 0.05);
      tl.end = tl.fromExit + 5;
      break;
    case "echoOut":
      // 締めは最後まで聞かせて、その最後の音をこだまさせる。しっかり鳴っている最後の 2 拍（拍が読めなければ 0.9 秒）から、こだまへ送り始める
      tl.fxStart = -((locked ? 2 * beat : 0.9) + Math.min(tail.ring, 2));
      tl.fromExit = 0.06;
      tl.toEntry = locked ? beat : 0.3;
      tl.toFade = 0.35;
      toStart = locked ? downbeatAfter(to, to.headSilence) : Math.max(0, to.headSilence - 0.05);
      handoff = tl.toEntry;
      tl.end = tl.fromExit + 4;
      break;
    case "backspin":
    case "brake":
      tl.spin = onBeat ? twoBeats : technique === "backspin" ? 0.9 : 1;
      tl.fromExit = tl.spin;
      tl.toEntry = tl.spin + (onBeat ? 0 : 0.1);
      handoff = tl.toEntry;
      tl.end = tl.toEntry + (technique === "backspin" ? 1.2 : 0.2);
      break;
    case "scratch":
      // 音が DISC_DB を切るあたりの拍の頭から、直前の音をこする
      tl.fxStart = -(onBeat ? twoBeats : 0.8);
      fromAt = strikeAt(from, tail.hit, tail.loudEnd) - tl.fxStart;
      tl.end = 0.2;
      break;
    case "reverse":
      // 音が DISC_DB を切るあたりの拍の頭で、直前の音を逆向きに鳴らす
      tl.fxStart = -(onBeat ? (own <= 0.6 ? own : own / 2) : 0.5);
      fromAt = strikeAt(from, tail.hit, tail.loudEnd) - tl.fxStart;
      tl.end = 0.2;
      break;
    case "buildup":
      // 助走は 10〜15 秒。拍が読めれば小節単位（4〜12 小節、偶数）にそろえる
      tl.fxStart = locked ? -buildupBars(beat) * 4 * beat : -BUILDUP_SECONDS_FREE;
      fromAt = beatAfter(from, tail.loudEnd); // しっかり鳴っている部分が終わる拍で落とす
      if (drop !== null) toStart = drop - 0.01;
      tl.end = 3.5;
      break;
    case "impact":
      fromAt = tail.end + 0.5 * beat; // 余韻の上で膨らませて、消えたところでドン
      tl.fxStart = -2 * beat;
      tl.fromExit = -0.5 * beat;
      if (drop !== null) toStart = drop - 0.01;
      tl.end = 3.5;
      break;
  }
  // 巻き戻しは、音が DISC_DB を切った所から。ブレーキは止める音が要るので、その少し手前から
  if (technique === "backspin") fromAt = Math.min(strikeAt(from, tail.hit, tail.loudEnd), from.duration - LAST_MARGIN);
  if (technique === "brake") fromAt = Math.min(strikeAt(from, tail.hit - BRAKE_TAIL, tail.loudEnd - BRAKE_TAIL), from.duration - LAST_MARGIN);
  // 使う音が小さい曲（だんだん消える終わりなど）でも、技が弱く聞こえないように持ち上げる
  if (REWIND.has(technique)) tl.boost = boostFor(from, fromAt + Math.min(0, tl.fxStart), technique === "scratch" ? SCRATCH_SOURCE : DISC_SOURCE);
  if (REWIND.has(technique)) toStart = Math.max(0, to.headSilence - LAST_MARGIN);
  // 入りの「ドン」と、こもった音が開く動きが終わるまで、技を終えない（途中で終えると、ぷつっと切れる）
  if (tl.entrance > 0) tl.end = Math.max(tl.end, tl.toEntry + ENTRANCE_SECONDS);
  // 前の曲：技が始まる位置が、鳴り始めより後で、ファイルが終わる前であること
  const earliest = fromAt + Math.min(tl.fxStart, tl.toEntry);
  if (earliest < from.headSilence + 2 || earliest > from.duration - LAST_MARGIN) return null;
  // こする・逆再生・インパクト以外は、ファイルの中で切り替える
  const pastEnd = technique === "scratch" || technique === "reverse" || technique === "impact" ? MAX_PAST_END : -LAST_MARGIN;
  if (fromAt > from.duration + pastEnd) fromAt = from.duration - LAST_MARGIN;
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
  for (const technique of [...candidates(from, to), ...SAFE, "reverse" as const]) { // reverse：ごく短い曲でも、時間割を作れることが多い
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
  if (tl.entrance > 0) tl.end = Math.max(tl.end, tl.toEntry + QUICK_ENTRANCE_SECONDS);
  return tl;
}
