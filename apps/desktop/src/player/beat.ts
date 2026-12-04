// 曲の拍（テンポ・拍の位置・小節の頭）を、低音の立ち上がりから推定する。Dpgk-Remix（拍を読んだつなぎ）が使う。
// 入力は 10 ミリ秒ごとの低音の強さ（audioProfile.ts の measureAudio が、曲を解析するときに一緒に測る）。
// 拍の位置は、曲の始まり（head）と終わり（tail）の 2 か所で別々に合わせる。
// テンポの推定がわずかにずれても、つなぐ場所の近くでは拍がずれないようにするため。

export const BEAT_HOP_SECONDS = 0.01; // 低音の強さを測る間隔（秒）
const MIN_BPM = 70;
const MAX_BPM = 180;
const PRIOR_BPM = 120; // 2 倍・半分の取り違えを防ぐ、ゆるい好み（よくあるテンポの真ん中）
const WINDOW_SECONDS = 30; // 拍の位置を合わせる範囲（始まりと終わりの、それぞれ 30 秒）
const MIN_SECONDS = 10; // これより短い音は推定しない
const ONSET_FLOOR = Math.log(1.2); // 2 割に満たない増え方は、立ち上がりに数えない（一定の音の、測り方による小さな揺らぎを拍と取り違えないように）
const ANCHOR_SECONDS = 8; // 間隔を測り直すときに、拍の位置を合わせる短い範囲

/** 拍の位置（秒）。offset は範囲の中の最初の拍、downbeat はその近くの小節の頭 */
export type BeatGrid = { offset: number; downbeat: number };

/** 曲の拍。confidence は 0〜1（拍がはっきりしているほど大きい） */
export type Beat = { bpm: number; confidence: number; head: BeatGrid; tail: BeatGrid };

/** 低音の強さの並びから、音の立ち上がりの強さの並びを作る（はっきり大きくなったところだけ。小さな揺らぎと、小さくなるところは 0） */
export function onsetEnvelope(energy: ArrayLike<number>): Float32Array {
  const onset = new Float32Array(energy.length);
  let before = Math.log(1e-10 + (energy[0] ?? 0));
  for (let i = 1; i < energy.length; i += 1) {
    const now = Math.log(1e-10 + energy[i]);
    onset[i] = Math.max(0, now - before - ONSET_FLOOR);
    before = now;
  }
  return onset;
}

/**
 * 立ち上がりの並び（hop 秒ごと）から拍を推定する。拍がはっきりしなければ null。
 * first・last は、音が鳴っている範囲（並びの番号）。拍の位置は、その始まりと終わりの近くで合わせる
 */
export function estimateBeat(onset: ArrayLike<number>, hop: number, first = 0, last = onset.length - 1): Beat | null {
  const n = onset.length;
  if (n * hop < MIN_SECONDS || last - first < MIN_SECONDS / hop) return null;
  let mean = 0;
  for (let i = 0; i < n; i += 1) mean += onset[i];
  mean /= n;
  // 自己相関の前に少しぼかす（拍の間隔が 10 ミリ秒の刻みに割り切れなくても、整数の間隔で山を拾えるように）
  let x = Float32Array.from(onset, (v) => v - mean);
  for (let pass = 0; pass < 2; pass += 1) {
    const blurred = new Float32Array(n);
    for (let i = 0; i < n; i += 1) blurred[i] = 0.25 * (x[i - 1] ?? x[i]) + 0.5 * x[i] + 0.25 * (x[i + 1] ?? x[i]);
    x = blurred;
  }
  const minLag = Math.floor(60 / (MAX_BPM * hop));
  const maxLag = Math.ceil(60 / (MIN_BPM * hop));
  // 自己相関：ある間隔だけずらして、どれだけ重なるか（拍の間隔で大きくなる）
  const acf = new Float64Array(maxLag + 2);
  for (let lag = 0; lag < acf.length && lag < n; lag += 1) {
    let sum = 0;
    for (let i = 0; i + lag < n; i += 1) sum += x[i] * x[i + lag];
    acf[lag] = sum / (n - lag);
  }
  if (acf[0] <= 0) return null;
  // いちばん強く重なる間隔を選ぶ。よくあるテンポを少しだけ好む
  let best = -1;
  let bestScore = -Infinity;
  for (let lag = minLag; lag <= maxLag; lag += 1) {
    const bpm = 60 / (lag * hop);
    const prior = Math.exp(-0.5 * (Math.log2(bpm / PRIOR_BPM) / 0.9) ** 2);
    const score = acf[lag] * (0.7 + 0.3 * prior);
    if (score > bestScore) {
      bestScore = score;
      best = lag;
    }
  }
  if (best < 0 || acf[best] <= 0) return null;
  // 半分の間隔にも同じくらい強い山があれば、本当の拍はそちら（小節ごとの強い拍に引っぱられて、半分のテンポと取り違えないように）
  const half = Math.round(best / 2);
  if (half >= minLag && acf[half] >= 0.7 * acf[best]) best = half;
  // 山の頂上を、前後の値から放物線で細かく求める（10 ミリ秒より細かい拍の間隔）
  const [a, b, c] = [acf[best - 1] ?? acf[best], acf[best], acf[best + 1] ?? acf[best]];
  const curve = a - 2 * b + c;
  let period = best + (curve < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / curve)) : 0);
  const confidence = Math.max(0, Math.min(1, acf[best] / acf[0]));
  // 間隔を細かく測り直す：始まりと終わりの短い範囲で拍の位置を合わせ、その間の拍の数で割る
  // （拍の間隔は 10 ミリ秒の刻みに割り切れないので、自己相関だけでは長い範囲で少しずつずれる）
  const anchor = Math.round(ANCHOR_SECONDS / hop);
  const start = gridIn(onset, period, first, Math.min(last, first + anchor), hop);
  const end = gridIn(onset, period, Math.max(first, last - anchor), last, hop);
  if (start && end) {
    const count = Math.round((end.offset - start.offset) / hop / period);
    if (count > 0) period = (end.offset - start.offset) / hop / count;
  }
  const window = Math.round(WINDOW_SECONDS / hop);
  const head = gridIn(onset, period, first, Math.min(last, first + window), hop);
  const tail = gridIn(onset, period, Math.max(first, last - window), last, hop);
  if (!head || !tail) return null;
  return { bpm: 60 / (period * hop), confidence, head, tail };
}

// from〜to の範囲で、拍の位置と小節の頭を合わせる（period は拍の間隔。並びの番号の単位）
function gridIn(onset: ArrayLike<number>, period: number, from: number, to: number, hop: number): BeatGrid | null {
  if (to - from < period * 4) return null;
  // 拍の位置：ずらし方を 1 つずつ試して、拍の上の立ち上がりの合計がいちばん大きいところ
  let phase = 0;
  let strongest = -1;
  const steps = Math.ceil(period);
  for (let shift = 0; shift < steps; shift += 1) {
    let sum = 0;
    for (let t = from + shift; t <= to; t += period) sum += onset[Math.round(t)] ?? 0;
    if (sum > strongest) {
      strongest = sum;
      phase = shift;
    }
  }
  if (strongest <= 0) return null;
  // 小節の頭：4 拍のうち、どれが 1 拍目か。いちばん強く鳴る拍を 1 拍目とする（キックやアクセントは小節の頭に来やすい）
  const sums = [0, 0, 0, 0];
  let k = 0;
  for (let t = from + phase; t <= to; t += period, k += 1) sums[k % 4] += onset[Math.round(t)] ?? 0;
  const one = sums.indexOf(Math.max(...sums));
  return { offset: (from + phase) * hop, downbeat: (from + phase + one * period) * hop };
}
