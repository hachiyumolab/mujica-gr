import { invoke, isTauri } from "@tauri-apps/api/core";
import { BEAT_HOP_SECONDS, estimateBeat, onsetEnvelope, type Beat } from "./beat";
import { spectrumCollector, type Spectrum } from "./spectrum";
import { isSavingStream } from "../library/savingStream";
import { readKeptProfile, readStoredProfile, serverAudioOf, storeProfile } from "./profileStore";

const BLOCK_SECONDS = 0.125;
const SILENCE_DB = -62;
const MIN_DB = -120;
const MAX_BYTES = 48 * 1024 * 1024;
const MAX_SECONDS = 15 * 60;
const MAX_PROFILES = 24;
const TARGET_LEVEL_DB = -20;
const HEADROOM_DB = -1;

// ===== オートミックス（曲間のつなぎ）の数字 =====
// 無音とみなす大きさ：その曲の代表音量より 40 dB 小さい（響きが長く残る曲の、余韻の終わりまでを「音」に数える）
const SILENCE_BELOW_LEVEL_DB = 40;
// 「しっかり鳴っている」とみなす大きさ：代表音量から 6 dB 以内（1 秒の平均で見る）
const FULL_BELOW_LEVEL_DB = 6;
const SMOOTH_SECONDS = 1;
// 始まりと終わりの「ほぼ一定の小さなノイズ」（テープのヒス・部屋の音など）は、無音と同じに飛ばす。
// 代表音量より 30 dB 以上小さく、大きさがほとんど変わらない（1 秒平均で 3 dB 以内）状態が 2 秒以上続いたら、ノイズとみなす。
// 本物のフェードアウトはどんどん小さくなっていく（20 秒かけて消える、ゆっくりのフェードでも 2 秒で約 6 dB）ので、ノイズとは見分けられる
const NOISE_BELOW_LEVEL_DB = 30;
const NOISE_FLAT_DB = 3;
const NOISE_MIN_SECONDS = 2;
// 終わり方は、最後の音のかたまりだけで見る。終わりの手前に 0.5 秒以上の無音（間）があれば、そこより後ろだけ
// （「ジャン」と最後に一音鳴らす曲の手前の間を、消え際と取り違えないように）
const GAP_SECONDS = 0.5;
// 重ねる長さ（実際の曲を聴き比べて決めた。2026-12-05）：
//   前の曲がだんだん小さくなって終わるときは、消え際の長さ（6〜10 秒）。
//   急に切れて終わるときは 6〜8 秒（次の曲がゆっくり始まるほど長く）
export const FADE_OUT_SECONDS = 1.5; // 消え際がこれ以上なら「だんだん小さくなって終わる曲」
export const OVERLAP_MIN = 6;
export const OVERLAP_MAX = 10;
export const HARD_END_MAX = 8;
// 音量の上げ下げの形（crossfadeVolumes の指数）。前の曲は締めをほぼそのまま聞かせて、最後の 1 秒あまりで引かせる。
// 次の曲は、その下に静かに入ってから立ち上がる。
// （前は急に終わる曲を 1.5 秒で下げていて、最後の一音ごと「スンッ」と落ちて聞こえた）
const FROM_SHAPE = 3.5;
const TO_SHAPE = 1.9;

// ===== D.P.G.K.モードの「曲のノリ」（0〜1）=====
// 音の大きさ・低音の多さ・低音の脈打ち方から決める。ドンシャン系ほど 1、しんみり系ほど 0 に近い。
// 演出の動きの大きさだけに使い、再生には使わない
const LOUD_FROM_DB = -22; // この大きさ以下は「静か」
const LOUD_TO_DB = -10; // この大きさ以上は「大きい」
const BASS_SHARE_FROM = 0.08; // 低音（150Hz 以下）が全体に占める割合
const BASS_SHARE_TO = 0.4;
const PUNCH_FROM = 0.05; // 低音が 0.125 秒ごとにどれだけ跳ねるか
const PUNCH_TO = 0.4;

// ===== D.P.G.K.モードの「盛り上がりの入り」（サビ入り・ドロップ）=====
// 直前 3 秒の平均より、直後 1 秒の平均が 6 dB 以上大きく、しかも曲のしっかり鳴る大きさに届いた瞬間。
// 曲の鳴り始めは数えない。近すぎる候補は、いちばん大きく変わったところ 1 つにまとめる
const IMPACT_BEFORE_SECONDS = 3;
const IMPACT_AFTER_SECONDS = 1;
const IMPACT_MIN_DB = 6; // これ以上の変化で数える
const IMPACT_FULL_DB = 18; // この変化で強さ 1
const IMPACT_LOUD_BELOW_LEVEL_DB = 4; // 直後の大きさが、代表音量からこの範囲に届くこと
const IMPACT_SKIP_START_SECONDS = 2; // 鳴り始めから、この間は数えない
const IMPACT_GAP_SECONDS = 8; // 2 つの間は、これ以上あける
export type Impact = { time: number; strength: number }; // time は秒、strength は 0〜1

export type AudioProfile = {
  levelDb: number; // 曲の代表音量（無音と小さい部分を除いた RMS）
  peak: number;
  headDb: number; // 鳴り始めの 0.75 秒の大きさ
  tailDb: number; // 鳴り終わりの 0.75 秒の大きさ
  headSilence: number; // 始まりの無音（秒。上限なし）
  tailSilence: number; // 終わりの無音（秒。上限なし）
  introSec: number; // 鳴り始めてから、しっかり鳴るまで（秒。だんだん大きくなる始まり方なら長い）
  outroSec: number; // しっかり鳴らなくなってから、音が消えるまで（秒。だんだん小さくなる終わり方なら長い）
  audibleSec: number; // 音が鳴っている長さ（秒）
  beat: Beat | null; // 拍（テンポ・拍の位置・小節の頭）。Dpgk-Remix が使う。拍がはっきりしなければ null
  motion: { stepSeconds: number; level: Float32Array; bass: Float32Array; spectrum: Spectrum; drive: number; impacts: Impact[] };
};

const gain = (db: number) => 10 ** (db / 20);
const level = (power: number) => Math.max(MIN_DB, 10 * Math.log10(power));
const mean = (powers: readonly number[]) => powers.reduce((sum, power) => sum + power, 0) / powers.length;
const between = (value: number, from: number, to: number) => Math.max(0, Math.min(1, (value - from) / (to - from)));

// 盛り上がりの入り（サビ入り・ドロップ）を探す。powers は 0.125 秒ごとの音の強さ、first は鳴り始めの位置
export function findImpacts(powers: readonly number[], levelDb: number, first: number, blockSeconds: number): Impact[] {
  const before = Math.round(IMPACT_BEFORE_SECONDS / blockSeconds);
  const after = Math.round(IMPACT_AFTER_SECONDS / blockSeconds);
  const sums = [0];
  for (const power of powers) sums.push(sums[sums.length - 1] + power);
  const average = (from: number, to: number) => (sums[to] - sums[from]) / (to - from);
  const found: Impact[] = [];
  const gap = Math.round(IMPACT_GAP_SECONDS / blockSeconds);
  let best: { index: number; jump: number } | null = null;
  const settle = () => {
    if (!best) return;
    const strength = Math.min(1, (best.jump - IMPACT_MIN_DB) / (IMPACT_FULL_DB - IMPACT_MIN_DB) * 0.75 + 0.25);
    found.push({ time: best.index * blockSeconds, strength });
    best = null;
  };
  const start = Math.max(before, first + Math.round(IMPACT_SKIP_START_SECONDS / blockSeconds));
  for (let i = start; i + after <= powers.length; i += 1) {
    if (best && i - best.index > gap / 2) settle(); // 候補から離れたら、確定する
    const next = level(average(i, i + after));
    if (next < levelDb - IMPACT_LOUD_BELOW_LEVEL_DB) continue;
    const jump = next - level(average(i - before, i));
    if (jump < IMPACT_MIN_DB) continue;
    const previous = found[found.length - 1];
    if (previous && i * blockSeconds - previous.time < IMPACT_GAP_SECONDS) continue;
    if (!best || jump > best.jump) best = { index: i, jump };
  }
  settle();
  return found;
}

// 曲のノリ（0〜1）。鳴っている区間（gate 以上）だけで測る
function driveOf(powers: readonly number[], bassPowers: readonly number[], levelDb: number, gate: number): number {
  let total = 0;
  let low = 0;
  let jumps = 0;
  let lows = 0;
  let count = 0;
  let before = -1;
  for (let i = 0; i < powers.length; i += 1) {
    if (powers[i] < gate) {
      before = -1;
      continue;
    }
    const amplitude = Math.sqrt(bassPowers[i]);
    total += powers[i];
    low += bassPowers[i];
    lows += amplitude;
    count += 1;
    if (before >= 0) jumps += Math.abs(amplitude - before);
    before = amplitude;
  }
  if (!count || !total) return 0;
  const loud = between(levelDb, LOUD_FROM_DB, LOUD_TO_DB);
  const share = between(low / total, BASS_SHARE_FROM, BASS_SHARE_TO);
  const punch = lows > 0 ? between(jumps / lows, PUNCH_FROM, PUNCH_TO) : 0;
  return 0.3 * loud + 0.35 * share + 0.35 * punch;
}

// チャンネルごとに二乗してから平均する。左右が逆位相でも音を無音と取り違えない。
// 無音と相対的に小さな区間を除いた RMS を使い、曲の中で音量を変え続けない。
export function measureAudio(channels: Float32Array[], sampleRate: number): AudioProfile | null {
  const length = channels[0]?.length ?? 0;
  if (!length || sampleRate <= 0) return null;
  const block = Math.max(1, Math.round(sampleRate * BLOCK_SECONDS));
  const powers: number[] = [];
  const bassPowers: number[] = [];
  const spectrum = spectrumCollector(sampleRate);
  // 演出が使う低音の動きも同じ音源から計測する。ミックス用の音量計算には影響させない。
  const bassAlpha = 1 - Math.exp(-2 * Math.PI * 150 / sampleRate);
  const low = new Float64Array(channels.length);
  // 拍を読むための、10 ミリ秒ごとの低音の強さ（キックの立ち上がりを細かく見る）
  const hop = Math.max(1, Math.round(sampleRate * BEAT_HOP_SECONDS));
  const fineBass = new Float64Array(Math.ceil(length / hop));
  let peak = 0;
  for (let start = 0; start < length; start += block) {
    const end = Math.min(length, start + block);
    let power = 0;
    let bassPower = 0;
    for (let channel = 0; channel < channels.length; channel += 1) {
      const samples = channels[channel];
      let bass = low[channel];
      for (let i = start; i < end; i += 1) {
        const sample = samples[i];
        power += sample * sample;
        peak = Math.max(peak, Math.abs(sample));
        bass += bassAlpha * (sample - bass);
        bassPower += bass * bass;
        fineBass[(i / hop) | 0] += bass * bass;
      }
      low[channel] = bass;
    }
    spectrum.add(channels, start, end);
    const size = (end - start) * channels.length;
    powers.push(power / size);
    bassPowers.push(bassPower / size);
  }
  const audible = powers.filter((power) => level(power) >= SILENCE_DB);
  if (!audible.length) return null;
  // 音が出ている部分の平均からさらに 10 dB 小さい部分は代表音量に数えない。
  const gate = mean(audible) / 10;
  const active = audible.filter((power) => power >= gate);
  const levelDb = level(mean(active));
  // 鳴り始め・鳴り終わり：その曲の代表音量から 40 dB 小さいところまでを「音」とする（決まった秒数で切らない）
  const silence = Math.max(SILENCE_DB, levelDb - SILENCE_BELOW_LEVEL_DB);
  let first = powers.findIndex((power) => level(power) >= silence);
  let last = powers.length - 1;
  while (level(powers[last]) < silence) last -= 1;
  const edge = Math.round(0.75 / BLOCK_SECONDS);
  // 1 秒の平均の大きさ（瞬間の山や谷に振り回されないように）。from〜to の範囲の中だけで平均する
  const half = Math.max(1, Math.round(SMOOTH_SECONDS / BLOCK_SECONDS / 2));
  const smoothIn = (i: number, from: number, to: number) =>
    level(mean(powers.slice(Math.max(from, i - half), Math.min(to + 1, i + half))));

  // 始まりと終わりの、ほぼ一定の小さなノイズを飛ばす
  const quiet = levelDb - NOISE_BELOW_LEVEL_DB;
  const noiseBlocks = Math.round(NOISE_MIN_SECONDS / BLOCK_SECONDS);
  {
    const ref = smoothIn(last, first, last);
    let j = last;
    while (j > first && smoothIn(j - 1, first, last) < quiet && Math.abs(smoothIn(j - 1, first, last) - ref) <= NOISE_FLAT_DB) j -= 1;
    if (ref < quiet && last - j + 1 >= noiseBlocks) {
      // 1 秒平均では、曲とノイズの境目がぼやける。短い区間ごとに見直して、境目まで詰める
      while (j > first && level(powers[j - 1]) < quiet && Math.abs(level(powers[j - 1]) - ref) <= NOISE_FLAT_DB * 2) j -= 1;
      last = j - 1;
    }
  }
  {
    const ref = smoothIn(first, first, last);
    let j = first;
    while (j < last && smoothIn(j + 1, first, last) < quiet && Math.abs(smoothIn(j + 1, first, last) - ref) <= NOISE_FLAT_DB) j += 1;
    if (ref < quiet && j - first + 1 >= noiseBlocks) {
      while (j < last && level(powers[j + 1]) < quiet && Math.abs(level(powers[j + 1]) - ref) <= NOISE_FLAT_DB * 2) j += 1;
      first = j + 1;
    }
  }
  // ノイズを飛ばしたあと、本当に鳴っているところまで詰める
  while (first < last && level(powers[first]) < silence) first += 1;
  while (last > first && level(powers[last]) < silence) last -= 1;

  // 終わり方を見るのは、最後の音のかたまりだけ（手前に 0.5 秒以上の間があれば、そこより後ろ）
  const gapBlocks = Math.round(GAP_SECONDS / BLOCK_SECONDS);
  let finalRun = last;
  for (let i = last, gap = 0; i >= first; i -= 1) {
    if (level(powers[i]) < silence) {
      gap += 1;
      if (gap >= gapBlocks) break;
    } else {
      gap = 0;
      finalRun = i;
    }
  }
  const smooth = (i: number) => smoothIn(i, first, last);
  const full = levelDb - FULL_BELOW_LEVEL_DB;
  let firstFull = first;
  while (firstFull < last && smooth(firstFull) < full) firstFull += 1;
  let lastFull = last;
  while (lastFull > finalRun && smoothIn(lastFull, finalRun, last) < full) lastFull -= 1;
  const reference = Math.max(0.0001, mean(active));
  // 曲ごとの代表音量を基準にして、音が大きい曲でも山と谷が見えるようにする。
  const visualLevel = (power: number) => {
    const relative = Math.sqrt(power / reference);
    return relative / (0.8 + relative);
  };
  return {
    levelDb,
    peak,
    headDb: level(mean(powers.slice(first, Math.min(first + edge, last + 1)))),
    tailDb: level(mean(powers.slice(Math.max(first, last - edge + 1), last + 1))),
    headSilence: first * BLOCK_SECONDS,
    tailSilence: Math.max(0, (length - (last + 1) * block) / sampleRate),
    introSec: (firstFull - first) * BLOCK_SECONDS,
    outroSec: (last - lastFull) * BLOCK_SECONDS,
    audibleSec: (last + 1 - first) * BLOCK_SECONDS,
    beat: estimateBeat(onsetEnvelope(fineBass), hop / sampleRate, Math.floor((first * block) / hop), Math.min(fineBass.length - 1, Math.floor(((last + 1) * block) / hop))),
    motion: {
      stepSeconds: block / sampleRate,
      level: Float32Array.from(powers, visualLevel),
      bass: Float32Array.from(bassPowers, visualLevel),
      spectrum: spectrum.finish(),
      drive: driveOf(powers, bassPowers, levelDb, gate),
      impacts: findImpacts(powers, levelDb, first, BLOCK_SECONDS),
    },
  };
}

// 大きい曲を下げ、小さい曲はヘッドルームと音量つまみの範囲内で上げる。
export function normalizedVolume(volume: number, profile: AudioProfile | null): number {
  if (!profile) return volume;
  const adjustment = Math.min(6, TARGET_LEVEL_DB - profile.levelDb);
  return Math.min(1, volume * gain(adjustment), gain(HEADROOM_DB) / profile.peak);
}

// 2 曲のつなぎ方を、波形から決める（決まった秒数ではない）。
//   ・前の曲の終わりの無音と、次の曲の始まりの無音は、長さに関係なく飛ばす（無音どうしを重ねない）
//   ・前の曲がだんだん小さくなって終わるなら、その長さ（6〜10 秒）を重ねる
//   ・前の曲が急に切れて終わるなら 6〜8 秒。次の曲がだんだん大きくなって始まるほど長くする
//   ・どちらの曲の、鳴っている長さの半分より長くは重ねない（とても短い曲を、まるごと重ねてしまわないように）
export function planCrossfade(from: AudioProfile, to: AudioProfile) {
  const fadesOut = from.outroSec >= FADE_OUT_SECONDS;
  const wanted = fadesOut
    ? Math.max(OVERLAP_MIN, Math.min(OVERLAP_MAX, from.outroSec))
    : Math.min(HARD_END_MAX, OVERLAP_MIN + to.introSec);
  const fadeSeconds = Math.max(0, Math.min(wanted, from.audibleSec / 2, to.audibleSec / 2));
  return {
    fadeSeconds,
    shape: TO_SHAPE,
    fromShape: FROM_SHAPE,
    skipHead: Math.max(0, to.headSilence - 0.05),
    skipTail: Math.max(0, from.tailSilence - 0.05),
  };
}

// 重ねている途中の 2 曲の音量。progress は 0〜1。shape は次の曲の上げ方、fromShape は前の曲の下げ方（大きいほど、終わり近くまで保つ）
// 重ねている途中で、音の主役が次の曲に入れ替わったか（次の曲の音量の形が、前の曲に追いついたか）。
// 画面の曲名・ジャケット・再生位置は、この時点で次の曲に切り替える。
// 音量のつまみや曲ごとの補正ではなく形だけで決める（消音中でも、同じ時点で切り替わる）
export function leadChanged(progress: number, shape: number, fromShape: number): boolean {
  const { from, to } = crossfadeVolumes(progress, shape, 1, 1, 0, 0, fromShape);
  return to >= from - 1e-9;
}

export const SEEK_FADE_MIN = 0.5; // シークのあと、これより短くしか重ねられないなら、重ねずに最後まで鳴らす

// 再生位置を動かして、重なりの区間（曲の終わりの手前）に入ったときに、重ねてよい長さ（秒）。
// 動かした先からすぐ重ね始めると、「曲の終盤を選んだのに、次の曲になる」ので、まず今の曲を聞かせて、残りの後ろ半分で重ねる。
// remainingAtSeek は、動かした位置から曲の終わりまでの長さ。区間の外なら、いつもの長さ
export function fadeAfterSeek(fadeSeconds: number, skipTail: number, remainingAtSeek: number): number {
  if (remainingAtSeek > skipTail + fadeSeconds) return fadeSeconds;
  return Math.max(0, (remainingAtSeek - skipTail) / 2);
}

export function crossfadeVolumes(progress: number, shape: number, fromLevel: number, toLevel: number, fromPeak: number, toPeak: number, fromShape = 1) {
  const from = fromLevel * Math.cos(progress ** fromShape * Math.PI / 2);
  const to = toLevel * Math.sin(progress ** shape * Math.PI / 2);
  // 2つの波形が同時に最も大きくなったときも、重ねた音が振り切れないようにする。
  const headroom = Math.max(1, from * fromPeak + to * toPeak);
  return { from: from / headroom, to: to / headroom };
}

async function readAudioForAnalysis(src: string, signal: AbortSignal): Promise<ArrayBuffer | null> {
  if (isTauri()) {
    const asset = /^(?:asset:\/\/localhost|https?:\/\/asset\.localhost)\/([^?#]+)$/.exec(src);
    if (asset) return invoke<ArrayBuffer>("local_audio_for_analysis", { path: decodeURIComponent(asset[1]) });
    const remote = /^(https?:\/\/[^?#]+)\/api\/v1\/library\/tracks\/([^/?#]+)\/audio$/.exec(src);
    if (remote) return invoke<ArrayBuffer>("mujica_audio_for_analysis", { baseUrl: remote[1], id: decodeURIComponent(remote[2]) });
  }
  const response = await fetch(src, { signal });
  // サーバーの不調や通信の途中切れは、読み直せば通ることがあるので、失敗（例外）として返す
  if (!response.ok || !response.body) throw new Error(`analysis read failed: ${response.status}`);
  // 大きすぎる曲は、読み直しても変わらない（null を返す）
  if (Number(response.headers.get("content-length")) > MAX_BYTES) return null;
  const reader = response.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BYTES) return null;
      chunks.push(value);
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
  return new Blob(chunks).arrayBuffer();
}

// PCM を残さず、小さな計測結果だけを再生中のセッションに覚える。
const profiles = new Map<string, AudioProfile | null>();
let pending: Promise<unknown> = Promise.resolve();

export function cachedProfile(src: string): AudioProfile | null {
  return profiles.get(src) ?? null;
}

// ===== 読み込みに失敗した曲の読み直し =====
// 電波が悪くて読み込みが途中で切れても、その曲を「解析できない曲」としては覚えない。
// 間をあけて（10 秒、20 秒、40 秒…最大 2 分）読み直し、通信が戻ったときはすぐに読み直す。
// 読み直しても結果が変わらない曲（長すぎる・大きすぎる・読めない形式）だけは、二度と読みにいかない
const RETRY_FIRST_MS = 10_000;
const RETRY_MAX_MS = 120_000;
const retries = new Map<string, { failures: number; at: number }>();
const unusable = new Set<string>();
const retryListeners = new Set<() => void>();

function notifyRetry(): void {
  retryListeners.forEach((listener) => listener());
}

function noteFailure(src: string): void {
  const failures = (retries.get(src)?.failures ?? 0) + 1;
  const delay = Math.min(RETRY_MAX_MS, RETRY_FIRST_MS * 2 ** (failures - 1));
  retries.set(src, { failures, at: Date.now() + delay });
  const timer = setTimeout(notifyRetry, delay);
  // テスト（Node）では、このタイマーのために終了を待たせない
  (timer as unknown as { unref?: () => void }).unref?.();
}

/** 待ち時間を待たずに、読み直しを待っている曲をすぐ読み直させる（通信が戻ったとき） */
export function retryProfilesNow(): void {
  for (const entry of retries.values()) entry.at = 0;
  notifyRetry();
}

if (typeof window !== "undefined") window.addEventListener("online", retryProfilesNow);

/** この曲の解析を、次に試してよい時刻（Date.now() の値）。今すぐ試してよいなら 0、二度と試さないなら Infinity */
export function profileRetryAt(src: string): number {
  if (unusable.has(src)) return Infinity;
  return retries.get(src)?.at ?? 0;
}

/** この曲の解析が終わっているか（結果が出た、または解析できない曲と分かった）。読み直しを待っている間は false */
export function profileSettled(src: string): boolean {
  return profiles.has(src) || unusable.has(src);
}

/** 読み直してよい時が来たら（待ち時間が過ぎた・通信が戻った）呼ぶ。戻り値で取り消す */
export function onProfileRetry(listener: () => void): () => void {
  retryListeners.add(listener);
  return () => {
    retryListeners.delete(listener);
  };
}

// 結果を覚える（blob: の URL は、その場限りなので覚えない）
function remember(src: string, profile: AudioProfile | null): void {
  if (src.startsWith("blob:")) return;
  if (profiles.size >= MAX_PROFILES) {
    const oldest = profiles.keys().next().value;
    if (oldest !== undefined) profiles.delete(oldest);
  }
  profiles.set(src, profile);
}

// 分析の計算をする係。はじめは画面側で計算し、アプリの起動時に裏の作業員（analysisClient.ts）へ差し替える
export type Analyzer = (channels: Float32Array[], sampleRate: number) => Promise<AudioProfile | null>;
let analyzer: Analyzer = async (channels, sampleRate) => measureAudio(channels, sampleRate);
export function setAnalyzer(next: Analyzer): void {
  analyzer = next;
}

// 解析している途中の曲（同じ曲を頼まれたら、新しく読まずに相乗りする）。
// 読み込み（Tauri の invoke）は途中で止められないので、一時停止→再開のように、取り消してすぐ頼み直すと、
// 最大 48MB を最後まで読んでは捨てて、また最初から読み直していた。相乗りなら 1 回で済む
const inflight = new Map<string, { promise: Promise<AudioProfile | null>; waiters: Set<AbortSignal>; release: () => void }>();

// 小さな解析結果（サーバーに前もって置いてあるもの・端末に保存した曲と一緒に置いたもの）を読む。
// 曲をまるごと読む解析とは別の、すぐ終わる読み込みなので、重い解析の順番待ちには並ばせない。
// 通信の失敗は例外（読めなかったので、曲から解析する）。まだ無いときは null
async function readReadyProfile(src: string, signal: AbortSignal): Promise<AudioProfile | null> {
  const kept = await readKeptProfile(src).catch(() => null);
  if (kept) return kept;
  const server = serverAudioOf(src);
  return server ? readStoredProfile(server, signal) : null;
}

export function loadAudioProfile(src: string, duration: number, signal: AbortSignal): Promise<AudioProfile | null> {
  if (!src || duration > MAX_SECONDS) return Promise.resolve(null);
  if (profiles.has(src)) return Promise.resolve(cachedProfile(src));
  // 解析できない曲と分かっている、または読み直しの待ち時間の途中なら、読みにいかない
  if (profileRetryAt(src) > Date.now()) return Promise.resolve(null);
  const mine = (profile: AudioProfile | null) => (signal.aborted ? null : profile); // 頼んだ人が取り消していたら、結果は渡さない
  const running = inflight.get(src);
  if (running) {
    running.waiters.add(signal);
    signal.addEventListener("abort", running.release, { once: true });
    return running.promise.then(mine);
  }
  const waiters = new Set([signal]);
  const abandoned = () => [...waiters].every((s) => s.aborted); // 頼んだ全員が取り消したか
  // 読み込みは、この仕事の自分の合図で止める。最初に頼んだ人の合図をそのまま使うと、その人が取り消しただけで、
  // 相乗りして待っている人がいても読み込みが止まり、待っている人に null が返る（次の曲を送ったときに、補正とつなぎが効かなくなる）
  const control = new AbortController();
  const release = () => {
    if (abandoned()) control.abort();
  };
  signal.addEventListener("abort", release, { once: true });
  const jobSignal = control.signal;
  const job = (async (): Promise<AudioProfile | null> => {
    // まず、前もって置いてある解析結果を探す（曲をまるごと読むより、ずっと小さく早い。通信を節約する再生でも読める）
    let ready: AudioProfile | null = null;
    let readFailed = false;
    try {
      ready = await readReadyProfile(src, jobSignal);
    } catch {
      readFailed = true; // 読めなければ、曲から解析する
    }
    if (abandoned()) return null;
    if (ready) {
      retries.delete(src);
      remember(src, ready);
      return ready;
    }
    // 曲から解析する。通信を節約する再生では、計測のために同じ曲をもう一度取らない。ブラウザーに解析の仕組みが無いときもできない
    if (isSavingStream(src) || typeof OfflineAudioContext === "undefined") {
      if (readFailed && !jobSignal.aborted) noteFailure(src); // 結果を読めなかっただけなら、時間をおいて読み直す
      return null;
    }
    // 先読みと選曲が重なっても、大きな音源を同時に何曲もデコードしない。
    const heavy = pending.then(() => analyzeFromAudio(src, jobSignal, abandoned));
    pending = heavy;
    return heavy;
  })().finally(() => {
    inflight.delete(src);
  });
  inflight.set(src, { promise: job, waiters, release });
  return job.then(mine);
}

// 曲をまるごと読んで解析する（重いので、1 曲ずつ順番に行う）
async function analyzeFromAudio(src: string, signal: AbortSignal, abandoned: () => boolean): Promise<AudioProfile | null> {
  if (abandoned()) return null;
  if (profiles.has(src)) return cachedProfile(src);
  try {
    let data: ArrayBuffer | null;
    try {
      data = await readAudioForAnalysis(src, signal);
    } catch {
      // 通信の失敗。頼んだ人が取り消したのでなければ、時間をおいて読み直す（その曲を諦めない）
      if (!abandoned() && !signal.aborted) noteFailure(src);
      return null;
    }
    if (abandoned()) return null;
    if (!data || data.byteLength > MAX_BYTES) {
      unusable.add(src);
      return null;
    }
    let audio: AudioBuffer;
    try {
      audio = await new OfflineAudioContext(1, 1, 24000).decodeAudioData(data);
    } catch {
      // 壊れた音源・未対応の形式は、読み直しても変わらない。元のプレーヤーでは通常どおり再生を試す
      unusable.add(src);
      return null;
    }
    if (abandoned()) return null;
    if (audio.duration > MAX_SECONDS) {
      unusable.add(src);
      return null;
    }
    const channels = Array.from({ length: audio.numberOfChannels }, (_, index) => audio.getChannelData(index));
    const profile = await analyzer(channels, audio.sampleRate);
    retries.delete(src);
    if (!profile) unusable.add(src); // 無音の曲など。読み直しても結果は変わらない
    remember(src, profile);
    // 元の音質から測った結果だけをサーバーに置く（小さくした音声では、音量の測り方が少し変わるため）。
    // 置けなくても、この端末では使えるので気にしない
    const server = serverAudioOf(src);
    if (profile && server?.original) void storeProfile(server, profile).catch(() => {});
    return profile;
  } catch {
    // 想定していない失敗も、元のプレーヤーでは通常どおり再生を試す。時間をおいて読み直す
    if (!abandoned()) noteFailure(src);
    return null;
  }
}
