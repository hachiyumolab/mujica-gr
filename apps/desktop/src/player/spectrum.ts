// 帯域ごとの音の強さ（スペクトラム）。D.P.G.K.モードの円形スペクトラムが使う。
// 事前の計測で 1 区間（0.125 秒）ごとに調べて小さく覚えておき、再生中は再生位置から引くだけにする（再生の経路には触らない）。

export const SPECTRUM_BANDS = 32;
const FFT_SIZE = 1024;
const MIN_HZ = 50;
const MAX_HZ = 10000;
const RANGE_DB = 42; // いちばん強いところから、この幅までを 0〜255 に割り当てる
const QUIET_FLOOR_DB = 30; // 弱い帯域でも、曲全体の最大からこれ以上は持ち上げない（無音を揺らさない）

export type Spectrum = Uint8Array; // [区間 0 の 32 帯域, 区間 1 の 32 帯域, ...]

// 高速フーリエ変換（長さは 2 の累乗。re・im をその場で書き換える）
function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const angle = (-2 * Math.PI) / size;
    const stepRe = Math.cos(angle);
    const stepIm = Math.sin(angle);
    for (let start = 0; start < n; start += size) {
      let wRe = 1;
      let wIm = 0;
      for (let k = 0; k < size / 2; k += 1) {
        const a = start + k;
        const b = a + size / 2;
        const tRe = re[b] * wRe - im[b] * wIm;
        const tIm = re[b] * wIm + im[b] * wRe;
        re[b] = re[a] - tRe;
        im[b] = im[a] - tIm;
        re[a] += tRe;
        im[a] += tIm;
        [wRe, wIm] = [wRe * stepRe - wIm * stepIm, wRe * stepIm + wIm * stepRe];
      }
    }
  }
}

// 帯域の境目（低い音ほど細かい、対数の等間隔）
export function bandEdges(sampleRate: number): number[] {
  const top = Math.min(MAX_HZ, sampleRate / 2);
  return Array.from({ length: SPECTRUM_BANDS + 1 }, (_, i) => MIN_HZ * (top / MIN_HZ) ** (i / SPECTRUM_BANDS));
}

// 区間を 1 つずつ渡して帯域の強さを集め、最後に finish() で 0〜255 にそろえる
export function spectrumCollector(sampleRate: number) {
  const edges = bandEdges(sampleRate);
  const binHz = sampleRate / FFT_SIZE;
  const window = Float64Array.from({ length: FFT_SIZE }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1)));
  const re = new Float64Array(FFT_SIZE);
  const im = new Float64Array(FFT_SIZE);
  const power = new Float64Array(FFT_SIZE / 2);
  const blocks: Float64Array[] = [];

  function add(channels: Float32Array[], start: number, end: number) {
    power.fill(0);
    // 区間の中ほどを切り出す（短い区間は、足りない分を無音にする）
    const from = start + Math.max(0, Math.floor((end - start - FFT_SIZE) / 2));
    // チャンネルごとに強さを出してから足す（左右が逆位相でも消えないように）
    for (const samples of channels) {
      for (let i = 0; i < FFT_SIZE; i += 1) {
        re[i] = from + i < end ? samples[from + i] * window[i] : 0;
        im[i] = 0;
      }
      fft(re, im);
      for (let k = 0; k < power.length; k += 1) power[k] += (re[k] * re[k] + im[k] * im[k]) / channels.length;
    }
    const bands = new Float64Array(SPECTRUM_BANDS);
    for (let band = 0; band < SPECTRUM_BANDS; band += 1) {
      const lo = edges[band] / binHz;
      const hi = edges[band + 1] / binHz;
      if (hi - lo < 1) {
        // 帯域が 1 目盛りより狭い低音は、隣り合う目盛りのあいだを補う
        const center = (lo + hi) / 2;
        const k = Math.min(power.length - 2, Math.floor(center));
        bands[band] = power[k] + (power[k + 1] - power[k]) * (center - k);
      } else {
        let max = 0;
        for (let k = Math.ceil(lo); k <= Math.min(power.length - 1, Math.floor(hi)); k += 1) max = Math.max(max, power[k]);
        bands[band] = max;
      }
    }
    blocks.push(bands);
  }

  function finish(): Spectrum {
    const peaks = new Float64Array(SPECTRUM_BANDS);
    for (const bands of blocks) for (let b = 0; b < SPECTRUM_BANDS; b += 1) peaks[b] = Math.max(peaks[b], bands[b]);
    const overall = Math.max(...peaks, 1e-12);
    const floor = overall * 10 ** (-QUIET_FLOOR_DB / 10);
    const out = new Uint8Array(blocks.length * SPECTRUM_BANDS);
    blocks.forEach((bands, index) => {
      for (let b = 0; b < SPECTRUM_BANDS; b += 1) {
        // 基準は、帯域の最大と曲全体の最大の中間。高い音はもともと弱いので持ち上げるが、
        // 帯域ごとの最大だけにすると、低音がわずかに漏れた帯域まで満点になってしまう
        const reference = Math.sqrt(Math.max(peaks[b], floor) * overall);
        const db = 10 * Math.log10(Math.max(bands[b], 1e-20) / reference);
        out[index * SPECTRUM_BANDS + b] = Math.round(255 * Math.max(0, Math.min(1, 1 + db / RANGE_DB)));
      }
    });
    return out;
  }

  return { add, finish };
}

// 再生位置の帯域の強さ（0〜1）に音量を掛けて out に足す。区間のあいだはなめらかに補う。
// オートミックス中は、鳴っている 2 曲を順に足す
export function addSpectrumAt(spectrum: Spectrum, stepSeconds: number, time: number, weight: number, out: Float32Array): void {
  const count = spectrum.length / SPECTRUM_BANDS;
  const position = time / stepSeconds - 0.5; // 区間の値は、区間の真ん中の時刻のもの
  if (!count || !Number.isFinite(position) || position >= count) return;
  const index = Math.max(0, Math.floor(position));
  const next = Math.min(count - 1, index + 1);
  const mix = Math.max(0, Math.min(1, position - index));
  for (let b = 0; b < SPECTRUM_BANDS; b += 1) {
    const a = spectrum[index * SPECTRUM_BANDS + b];
    const z = spectrum[next * SPECTRUM_BANDS + b];
    out[b] = Math.min(1, out[b] + ((a + (z - a) * mix) / 255) * weight);
  }
}
