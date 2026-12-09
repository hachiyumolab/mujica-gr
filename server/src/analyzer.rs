//! 曲の解析（音量・始まりと終わりの無音・拍・帯域ごとの強さ・盛り上がりの位置）。
//!
//! 画面側（`apps/desktop/src/player/audioProfile.ts`・`beat.ts`・`spectrum.ts`）の `measureAudio` と同じ計算を Rust に写したもの。
//! サーバーが曲を前もって解析しておき、端末は曲をまるごと読み直さずに結果だけを受け取れるようにする。
//!
//! - 計算のやり方を変えたら、画面側と必ず同じに直し、`ANALYSIS_VERSION`（画面側の `profileStore.ts` と同じ値）を上げる。
//! - 画面側の結果と同じになることは、`analyzer_golden.json`（画面側で作った正解）との突き合わせで確かめている。
//! - 数の扱いは画面側に合わせる（`Float32Array` に入れる値は f32 に丸める。`Math.round` は .5 を切り上げる）。

use serde_json::{json, Value};

const BLOCK_SECONDS: f64 = 0.125;
const SILENCE_DB: f64 = -62.0;
const MIN_DB: f64 = -120.0;
const SILENCE_BELOW_LEVEL_DB: f64 = 40.0;
const FULL_BELOW_LEVEL_DB: f64 = 6.0;
const SMOOTH_SECONDS: f64 = 1.0;
const NOISE_BELOW_LEVEL_DB: f64 = 30.0;
const NOISE_FLAT_DB: f64 = 3.0;
const NOISE_MIN_SECONDS: f64 = 2.0;
const GAP_SECONDS: f64 = 0.5;

const LOUD_FROM_DB: f64 = -22.0;
const LOUD_TO_DB: f64 = -10.0;
const BASS_SHARE_FROM: f64 = 0.08;
const BASS_SHARE_TO: f64 = 0.4;
const PUNCH_FROM: f64 = 0.05;
const PUNCH_TO: f64 = 0.4;

const IMPACT_BEFORE_SECONDS: f64 = 3.0;
const IMPACT_AFTER_SECONDS: f64 = 1.0;
const IMPACT_MIN_DB: f64 = 6.0;
const IMPACT_FULL_DB: f64 = 18.0;
const IMPACT_LOUD_BELOW_LEVEL_DB: f64 = 4.0;
const IMPACT_SKIP_START_SECONDS: f64 = 2.0;
const IMPACT_GAP_SECONDS: f64 = 8.0;

/// 解析のやり方の番号（画面側の `ANALYSIS_VERSION` と同じ値にする）
pub const ANALYSIS_VERSION: u32 = 1;
/// 解析する曲の長さの上限（秒。画面側の `MAX_SECONDS` と同じ）
pub const MAX_SECONDS: f64 = 15.0 * 60.0;
/// 解析用に音声を読み替えるときの標本化周波数（画面側の解析と同じ）
pub const SAMPLE_RATE: u32 = 24000;

// ===== 帯域ごとの強さ（spectrum.ts）=====
const SPECTRUM_BANDS: usize = 32;
const FFT_SIZE: usize = 1024;
const MIN_HZ: f64 = 50.0;
const MAX_HZ: f64 = 10000.0;
const RANGE_DB: f64 = 42.0;
const QUIET_FLOOR_DB: f64 = 30.0;

// ===== 拍（beat.ts）=====
const BEAT_HOP_SECONDS: f64 = 0.01;
const MIN_BPM: f64 = 70.0;
const MAX_BPM: f64 = 180.0;
const PRIOR_BPM: f64 = 120.0;
const WINDOW_SECONDS: f64 = 30.0;
const MIN_SECONDS: f64 = 10.0;
const ANCHOR_SECONDS: f64 = 8.0;

/// JavaScript の `Math.round`（.5 は大きいほうへ）
fn round(value: f64) -> f64 {
    (value + 0.5).floor()
}

fn level(power: f64) -> f64 {
    (10.0 * power.log10()).max(MIN_DB)
}

fn mean(values: &[f64]) -> f64 {
    values.iter().sum::<f64>() / values.len() as f64
}

fn between(value: f64, from: f64, to: f64) -> f64 {
    ((value - from) / (to - from)).clamp(0.0, 1.0)
}

fn fft(re: &mut [f64], im: &mut [f64]) {
    let n = re.len();
    let mut j = 0usize;
    for i in 1..n {
        let mut bit = n >> 1;
        while j & bit != 0 {
            j ^= bit;
            bit >>= 1;
        }
        j ^= bit;
        if i < j {
            re.swap(i, j);
            im.swap(i, j);
        }
    }
    let mut size = 2;
    while size <= n {
        let angle = -2.0 * std::f64::consts::PI / size as f64;
        let (step_re, step_im) = (angle.cos(), angle.sin());
        let mut start = 0;
        while start < n {
            let (mut w_re, mut w_im) = (1.0f64, 0.0f64);
            for k in 0..size / 2 {
                let a = start + k;
                let b = a + size / 2;
                let t_re = re[b] * w_re - im[b] * w_im;
                let t_im = re[b] * w_im + im[b] * w_re;
                re[b] = re[a] - t_re;
                im[b] = im[a] - t_im;
                re[a] += t_re;
                im[a] += t_im;
                let next = (w_re * step_re - w_im * step_im, w_re * step_im + w_im * step_re);
                w_re = next.0;
                w_im = next.1;
            }
            start += size;
        }
        size <<= 1;
    }
}

fn band_edges(sample_rate: f64) -> Vec<f64> {
    let top = MAX_HZ.min(sample_rate / 2.0);
    (0..=SPECTRUM_BANDS)
        .map(|i| MIN_HZ * (top / MIN_HZ).powf(i as f64 / SPECTRUM_BANDS as f64))
        .collect()
}

struct SpectrumCollector {
    edges: Vec<f64>,
    bin_hz: f64,
    window: Vec<f64>,
    re: Vec<f64>,
    im: Vec<f64>,
    power: Vec<f64>,
    blocks: Vec<[f64; SPECTRUM_BANDS]>,
}

impl SpectrumCollector {
    fn new(sample_rate: f64) -> Self {
        Self {
            edges: band_edges(sample_rate),
            bin_hz: sample_rate / FFT_SIZE as f64,
            window: (0..FFT_SIZE)
                .map(|i| 0.5 - 0.5 * (2.0 * std::f64::consts::PI * i as f64 / (FFT_SIZE - 1) as f64).cos())
                .collect(),
            re: vec![0.0; FFT_SIZE],
            im: vec![0.0; FFT_SIZE],
            power: vec![0.0; FFT_SIZE / 2],
            blocks: Vec::new(),
        }
    }

    fn add(&mut self, channels: &[Vec<f32>], start: usize, end: usize) {
        self.power.iter_mut().for_each(|p| *p = 0.0);
        let from = start + ((end - start) as isize - FFT_SIZE as isize).max(0) as usize / 2;
        for samples in channels {
            for i in 0..FFT_SIZE {
                self.re[i] = if from + i < end { samples[from + i] as f64 * self.window[i] } else { 0.0 };
                self.im[i] = 0.0;
            }
            fft(&mut self.re, &mut self.im);
            for k in 0..self.power.len() {
                self.power[k] += (self.re[k] * self.re[k] + self.im[k] * self.im[k]) / channels.len() as f64;
            }
        }
        let mut bands = [0.0f64; SPECTRUM_BANDS];
        for (band, slot) in bands.iter_mut().enumerate() {
            let lo = self.edges[band] / self.bin_hz;
            let hi = self.edges[band + 1] / self.bin_hz;
            if hi - lo < 1.0 {
                let center = (lo + hi) / 2.0;
                let k = (self.power.len() - 2).min(center.floor() as usize);
                *slot = self.power[k] + (self.power[k + 1] - self.power[k]) * (center - k as f64);
            } else {
                let mut max = 0.0f64;
                let last = (self.power.len() - 1).min(hi.floor() as usize);
                let mut k = lo.ceil() as usize;
                while k <= last {
                    max = max.max(self.power[k]);
                    k += 1;
                }
                *slot = max;
            }
        }
        self.blocks.push(bands);
    }

    fn finish(&self) -> Vec<u8> {
        let mut peaks = [0.0f64; SPECTRUM_BANDS];
        for bands in &self.blocks {
            for b in 0..SPECTRUM_BANDS {
                peaks[b] = peaks[b].max(bands[b]);
            }
        }
        let overall = peaks.iter().cloned().fold(1e-12, f64::max);
        let floor = overall * 10f64.powf(-QUIET_FLOOR_DB / 10.0);
        let mut out = Vec::with_capacity(self.blocks.len() * SPECTRUM_BANDS);
        for bands in &self.blocks {
            for b in 0..SPECTRUM_BANDS {
                let reference = (peaks[b].max(floor) * overall).sqrt();
                let db = 10.0 * (bands[b].max(1e-20) / reference).log10();
                out.push(round(255.0 * (1.0 + db / RANGE_DB).clamp(0.0, 1.0)) as u8);
            }
        }
        out
    }
}

// ===== 拍 =====

#[derive(Clone, Copy)]
struct BeatGrid {
    offset: f64,
    downbeat: f64,
}

struct Beat {
    bpm: f64,
    confidence: f64,
    head: BeatGrid,
    tail: BeatGrid,
}

/// 低音の強さから、音の立ち上がりの強さを作る（Float32Array に入れるので f32 に丸める）
fn onset_envelope(energy: &[f64]) -> Vec<f32> {
    let floor = 1.2f64.ln();
    let mut onset = vec![0.0f32; energy.len()];
    let mut before = (1e-10 + energy.first().copied().unwrap_or(0.0)).ln();
    for i in 1..energy.len() {
        let now = (1e-10 + energy[i]).ln();
        onset[i] = (now - before - floor).max(0.0) as f32;
        before = now;
    }
    onset
}

fn at(onset: &[f32], t: f64) -> f64 {
    let index = round(t);
    if index < 0.0 {
        return 0.0;
    }
    onset.get(index as usize).copied().unwrap_or(0.0) as f64
}

fn grid_in(onset: &[f32], period: f64, from: f64, to: f64, hop: f64) -> Option<BeatGrid> {
    if to - from < period * 4.0 {
        return None;
    }
    let mut phase = 0.0;
    let mut strongest = -1.0;
    let steps = period.ceil() as usize;
    for shift in 0..steps {
        let mut sum = 0.0;
        let mut t = from + shift as f64;
        while t <= to {
            sum += at(onset, t);
            t += period;
        }
        if sum > strongest {
            strongest = sum;
            phase = shift as f64;
        }
    }
    if strongest <= 0.0 {
        return None;
    }
    let mut sums = [0.0f64; 4];
    let mut k = 0usize;
    let mut t = from + phase;
    while t <= to {
        sums[k % 4] += at(onset, t);
        t += period;
        k += 1;
    }
    let max = sums.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
    let one = sums.iter().position(|s| *s == max).unwrap_or(0);
    Some(BeatGrid { offset: (from + phase) * hop, downbeat: (from + phase + one as f64 * period) * hop })
}

fn estimate_beat(onset: &[f32], hop: f64, first: usize, last: usize) -> Option<Beat> {
    let n = onset.len();
    if n as f64 * hop < MIN_SECONDS || (last as f64 - first as f64) < MIN_SECONDS / hop {
        return None;
    }
    let mean_onset = onset.iter().map(|v| *v as f64).sum::<f64>() / n as f64;
    let mut x: Vec<f32> = onset.iter().map(|v| (*v as f64 - mean_onset) as f32).collect();
    for _ in 0..2 {
        let mut blurred = vec![0.0f32; n];
        for i in 0..n {
            let before = if i > 0 { x[i - 1] } else { x[i] } as f64;
            let after = if i + 1 < n { x[i + 1] } else { x[i] } as f64;
            blurred[i] = (0.25 * before + 0.5 * x[i] as f64 + 0.25 * after) as f32;
        }
        x = blurred;
    }
    let min_lag = (60.0 / (MAX_BPM * hop)).floor() as usize;
    let max_lag = (60.0 / (MIN_BPM * hop)).ceil() as usize;
    let mut acf = vec![0.0f64; max_lag + 2];
    for lag in 0..acf.len().min(n) {
        let mut sum = 0.0;
        for i in 0..n - lag {
            sum += x[i] as f64 * x[i + lag] as f64;
        }
        acf[lag] = sum / (n - lag) as f64;
    }
    if acf[0] <= 0.0 {
        return None;
    }
    let mut best: i64 = -1;
    let mut best_score = f64::NEG_INFINITY;
    for lag in min_lag..=max_lag {
        let bpm = 60.0 / (lag as f64 * hop);
        let prior = (-0.5 * ((bpm / PRIOR_BPM).log2() / 0.9).powi(2)).exp();
        let score = acf[lag] * (0.7 + 0.3 * prior);
        if score > best_score {
            best_score = score;
            best = lag as i64;
        }
    }
    if best < 0 || acf[best as usize] <= 0.0 {
        return None;
    }
    let mut best = best as usize;
    let half = round(best as f64 / 2.0) as usize;
    if half >= min_lag && acf[half] >= 0.7 * acf[best] {
        best = half;
    }
    let a = if best >= 1 { acf[best - 1] } else { acf[best] };
    let b = acf[best];
    let c = acf.get(best + 1).copied().unwrap_or(acf[best]);
    let curve = a - 2.0 * b + c;
    let mut period = best as f64 + if curve < 0.0 { (0.5 * (a - c) / curve).clamp(-0.5, 0.5) } else { 0.0 };
    let confidence = (acf[best] / acf[0]).clamp(0.0, 1.0);
    let anchor = round(ANCHOR_SECONDS / hop) as usize;
    let (first_f, last_f) = (first as f64, last as f64);
    let start = grid_in(onset, period, first_f, last.min(first + anchor) as f64, hop);
    let end = grid_in(onset, period, first.max(last.saturating_sub(anchor)) as f64, last_f, hop);
    if let (Some(start), Some(end)) = (start, end) {
        let count = round((end.offset - start.offset) / hop / period);
        if count > 0.0 {
            period = (end.offset - start.offset) / hop / count;
        }
    }
    let window = round(WINDOW_SECONDS / hop) as usize;
    let head = grid_in(onset, period, first_f, last.min(first + window) as f64, hop)?;
    let tail = grid_in(onset, period, first.max(last.saturating_sub(window)) as f64, last_f, hop)?;
    Some(Beat { bpm: 60.0 / (period * hop), confidence, head, tail })
}

// ===== 盛り上がりの入り・曲のノリ =====

struct Impact {
    time: f64,
    strength: f64,
}

fn find_impacts(powers: &[f64], level_db: f64, first: usize, block_seconds: f64) -> Vec<Impact> {
    let before = round(IMPACT_BEFORE_SECONDS / block_seconds) as usize;
    let after = round(IMPACT_AFTER_SECONDS / block_seconds) as usize;
    let mut sums = vec![0.0f64];
    for power in powers {
        sums.push(sums[sums.len() - 1] + power);
    }
    let average = |from: usize, to: usize| (sums[to] - sums[from]) / (to - from) as f64;
    let mut found: Vec<Impact> = Vec::new();
    let gap = round(IMPACT_GAP_SECONDS / block_seconds);
    let mut best: Option<(usize, f64)> = None;
    let settle = |best: &mut Option<(usize, f64)>, found: &mut Vec<Impact>| {
        if let Some((index, jump)) = best.take() {
            let strength = ((jump - IMPACT_MIN_DB) / (IMPACT_FULL_DB - IMPACT_MIN_DB) * 0.75 + 0.25).min(1.0);
            found.push(Impact { time: index as f64 * block_seconds, strength });
        }
    };
    let start = before.max(first + round(IMPACT_SKIP_START_SECONDS / block_seconds) as usize);
    let mut i = start;
    while i + after <= powers.len() {
        if let Some((index, _)) = best {
            if (i - index) as f64 > gap / 2.0 {
                settle(&mut best, &mut found);
            }
        }
        let next = level(average(i, i + after));
        if next >= level_db - IMPACT_LOUD_BELOW_LEVEL_DB {
            let jump = next - level(average(i - before, i));
            if jump >= IMPACT_MIN_DB {
                let too_near = found.last().is_some_and(|p| i as f64 * block_seconds - p.time < IMPACT_GAP_SECONDS);
                if !too_near && best.map_or(true, |(_, best_jump)| jump > best_jump) {
                    best = Some((i, jump));
                }
            }
        }
        i += 1;
    }
    settle(&mut best, &mut found);
    found
}

fn drive_of(powers: &[f64], bass_powers: &[f64], level_db: f64, gate: f64) -> f64 {
    let (mut total, mut low, mut jumps, mut lows, mut count) = (0.0, 0.0, 0.0, 0.0, 0usize);
    let mut before = -1.0f64;
    for i in 0..powers.len() {
        if powers[i] < gate {
            before = -1.0;
            continue;
        }
        let amplitude = bass_powers[i].sqrt();
        total += powers[i];
        low += bass_powers[i];
        lows += amplitude;
        count += 1;
        if before >= 0.0 {
            jumps += (amplitude - before).abs();
        }
        before = amplitude;
    }
    if count == 0 || total == 0.0 {
        return 0.0;
    }
    let loud = between(level_db, LOUD_FROM_DB, LOUD_TO_DB);
    let share = between(low / total, BASS_SHARE_FROM, BASS_SHARE_TO);
    let punch = if lows > 0.0 { between(jumps / lows, PUNCH_FROM, PUNCH_TO) } else { 0.0 };
    0.3 * loud + 0.35 * share + 0.35 * punch
}

// ===== 解析本体 =====

/// 解析の結果（画面側の `AudioProfile`）。`to_json` で、画面側が読める形にする
pub struct Profile {
    level_db: f64,
    peak: f64,
    head_db: f64,
    tail_db: f64,
    head_silence: f64,
    tail_silence: f64,
    intro_sec: f64,
    outro_sec: f64,
    audible_sec: f64,
    beat: Option<Beat>,
    step_seconds: f64,
    level: Vec<f32>,
    bass: Vec<f32>,
    spectrum: Vec<u8>,
    drive: f64,
    impacts: Vec<Impact>,
}

/// 無音の曲などは None（画面側の `measureAudio` と同じ）。channels は、チャンネルごとの標本の並び
pub fn measure_audio(channels: &[Vec<f32>], sample_rate: u32) -> Option<Profile> {
    let length = channels.first().map_or(0, |c| c.len());
    if length == 0 || sample_rate == 0 {
        return None;
    }
    let sr = sample_rate as f64;
    let block = ((sr * BLOCK_SECONDS).round() as usize).max(1);
    let mut powers: Vec<f64> = Vec::new();
    let mut bass_powers: Vec<f64> = Vec::new();
    let mut spectrum = SpectrumCollector::new(sr);
    let bass_alpha = 1.0 - (-2.0 * std::f64::consts::PI * 150.0 / sr).exp();
    let mut low = vec![0.0f64; channels.len()];
    let hop = ((sr * BEAT_HOP_SECONDS).round() as usize).max(1);
    let mut fine_bass = vec![0.0f64; length.div_ceil(hop)];
    let mut peak = 0.0f64;
    let mut start = 0;
    while start < length {
        let end = length.min(start + block);
        let (mut power, mut bass_power) = (0.0f64, 0.0f64);
        for (channel, samples) in channels.iter().enumerate() {
            let mut bass = low[channel];
            for i in start..end {
                let sample = samples[i] as f64;
                power += sample * sample;
                peak = peak.max(sample.abs());
                bass += bass_alpha * (sample - bass);
                bass_power += bass * bass;
                fine_bass[i / hop] += bass * bass;
            }
            low[channel] = bass;
        }
        spectrum.add(channels, start, end);
        let size = ((end - start) * channels.len()) as f64;
        powers.push(power / size);
        bass_powers.push(bass_power / size);
        start += block;
    }
    let audible: Vec<f64> = powers.iter().copied().filter(|p| level(*p) >= SILENCE_DB).collect();
    if audible.is_empty() {
        return None;
    }
    let gate = mean(&audible) / 10.0;
    let active: Vec<f64> = audible.iter().copied().filter(|p| *p >= gate).collect();
    let level_db = level(mean(&active));
    let silence = SILENCE_DB.max(level_db - SILENCE_BELOW_LEVEL_DB);
    let mut first = powers.iter().position(|p| level(*p) >= silence)?;
    let mut last = powers.len() - 1;
    while level(powers[last]) < silence {
        if last == 0 {
            return None;
        }
        last -= 1;
    }
    let edge = round(0.75 / BLOCK_SECONDS) as usize;
    let half = ((SMOOTH_SECONDS / BLOCK_SECONDS / 2.0).round() as usize).max(1);
    let smooth_in = |i: usize, from: usize, to: usize| {
        let lo = from.max(i.saturating_sub(half));
        let hi = (to + 1).min(i + half);
        level(mean(&powers[lo..hi]))
    };

    // 始まりと終わりの、ほぼ一定の小さなノイズを飛ばす
    let quiet = level_db - NOISE_BELOW_LEVEL_DB;
    let noise_blocks = round(NOISE_MIN_SECONDS / BLOCK_SECONDS) as usize;
    {
        let reference = smooth_in(last, first, last);
        let mut j = last;
        while j > first && smooth_in(j - 1, first, last) < quiet && (smooth_in(j - 1, first, last) - reference).abs() <= NOISE_FLAT_DB {
            j -= 1;
        }
        if reference < quiet && last - j + 1 >= noise_blocks {
            while j > first && level(powers[j - 1]) < quiet && (level(powers[j - 1]) - reference).abs() <= NOISE_FLAT_DB * 2.0 {
                j -= 1;
            }
            last = j.saturating_sub(1);
        }
    }
    {
        let reference = smooth_in(first, first, last);
        let mut j = first;
        while j < last && smooth_in(j + 1, first, last) < quiet && (smooth_in(j + 1, first, last) - reference).abs() <= NOISE_FLAT_DB {
            j += 1;
        }
        if reference < quiet && j - first + 1 >= noise_blocks {
            while j < last && level(powers[j + 1]) < quiet && (level(powers[j + 1]) - reference).abs() <= NOISE_FLAT_DB * 2.0 {
                j += 1;
            }
            first = j + 1;
        }
    }
    while first < last && level(powers[first]) < silence {
        first += 1;
    }
    while last > first && level(powers[last]) < silence {
        last -= 1;
    }
    if first > last {
        return None; // ノイズを飛ばしたら何も残らない
    }

    // 終わり方を見るのは、最後の音のかたまりだけ
    let gap_blocks = round(GAP_SECONDS / BLOCK_SECONDS) as usize;
    let mut final_run = last;
    {
        let mut gap = 0usize;
        let mut i = last as isize;
        while i >= first as isize {
            let index = i as usize;
            if level(powers[index]) < silence {
                gap += 1;
                if gap >= gap_blocks {
                    break;
                }
            } else {
                gap = 0;
                final_run = index;
            }
            i -= 1;
        }
    }
    let full = level_db - FULL_BELOW_LEVEL_DB;
    let mut first_full = first;
    while first_full < last && smooth_in(first_full, first, last) < full {
        first_full += 1;
    }
    let mut last_full = last;
    while last_full > final_run && smooth_in(last_full, final_run, last) < full {
        last_full -= 1;
    }
    let reference = mean(&active).max(0.0001);
    let visual_level = |power: f64| {
        let relative = (power / reference).sqrt();
        (relative / (0.8 + relative)) as f32
    };
    let beat = estimate_beat(
        &onset_envelope(&fine_bass),
        hop as f64 / sr,
        (first * block) / hop,
        (fine_bass.len() - 1).min(((last + 1) * block) / hop),
    );
    Some(Profile {
        level_db,
        peak,
        head_db: level(mean(&powers[first..(first + edge).min(last + 1)])),
        tail_db: level(mean(&powers[first.max((last + 1).saturating_sub(edge))..last + 1])),
        head_silence: first as f64 * BLOCK_SECONDS,
        tail_silence: ((length as f64 - (last + 1) as f64 * block as f64) / sr).max(0.0),
        intro_sec: (first_full - first) as f64 * BLOCK_SECONDS,
        outro_sec: (last - last_full) as f64 * BLOCK_SECONDS,
        audible_sec: (last + 1 - first) as f64 * BLOCK_SECONDS,
        beat,
        step_seconds: block as f64 / sr,
        level: powers.iter().map(|p| visual_level(*p)).collect(),
        bass: bass_powers.iter().map(|p| visual_level(*p)).collect(),
        spectrum: spectrum.finish(),
        drive: drive_of(&powers, &bass_powers, level_db, gate),
        impacts: find_impacts(&powers, level_db, first, BLOCK_SECONDS),
    })
}

// ===== 画面側が読める形（profileStore.ts の encodeProfile と同じ）=====

fn base64(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let n = (chunk[0] as u32) << 16 | (*chunk.get(1).unwrap_or(&0) as u32) << 8 | *chunk.get(2).unwrap_or(&0) as u32;
        out.push(TABLE[(n >> 18) as usize & 63] as char);
        out.push(TABLE[(n >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 { TABLE[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if chunk.len() > 2 { TABLE[n as usize & 63] as char } else { '=' });
    }
    out
}

fn floats_base64(values: &[f32]) -> String {
    let bytes: Vec<u8> = values.iter().flat_map(|v| v.to_le_bytes()).collect();
    base64(&bytes)
}

impl Profile {
    pub fn to_json(&self) -> Value {
        let grid = |g: &BeatGrid| json!({ "offset": g.offset, "downbeat": g.downbeat });
        json!({
            "levelDb": self.level_db,
            "peak": self.peak,
            "headDb": self.head_db,
            "tailDb": self.tail_db,
            "headSilence": self.head_silence,
            "tailSilence": self.tail_silence,
            "introSec": self.intro_sec,
            "outroSec": self.outro_sec,
            "audibleSec": self.audible_sec,
            "beat": self.beat.as_ref().map(|b| json!({
                "bpm": b.bpm,
                "confidence": b.confidence,
                "head": grid(&b.head),
                "tail": grid(&b.tail),
            })),
            "motion": {
                "stepSeconds": self.step_seconds,
                "drive": self.drive,
                "impacts": self.impacts.iter().map(|i| json!({ "time": i.time, "strength": i.strength })).collect::<Vec<_>>(),
                "level": floats_base64(&self.level),
                "bass": floats_base64(&self.bass),
                "spectrum": base64(&self.spectrum),
            },
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 画面側の `measureAudio` で作った正解（`analyzer_golden.json`）と同じ曲を、同じ式で作る。
    /// 正解は `apps/desktop/scripts/dump-analysis-golden.ts` で作り直せる。
    fn signal() -> Vec<Vec<f32>> {
        let sr = SAMPLE_RATE as f64;
        let total = (sr * 40.0) as usize;
        let make = |pan: f64| {
            (0..total)
                .map(|i| {
                    let t = i as f64 / sr;
                    if t < 2.0 || t > 37.0 {
                        return 0.0f32; // 始まりと終わりの無音
                    }
                    let beat = t % 0.5; // 120 BPM
                    let kick = (-beat * 18.0).exp() * (2.0 * std::f64::consts::PI * 55.0 * t).sin();
                    let tone = (2.0 * std::f64::consts::PI * (330.0 + 110.0 * pan) * t).sin();
                    let quiet = if t < 20.0 { 0.08 } else { 1.0 }; // 20 秒で盛り上がる
                    let fade = if t > 33.0 { ((37.0 - t) / 4.0).max(0.0) } else { 1.0 };
                    ((0.6 * kick + 0.22 * tone) * quiet * fade) as f32
                })
                .collect::<Vec<f32>>()
        };
        vec![make(0.0), make(1.0)]
    }

    fn close(actual: f64, expected: f64, tolerance: f64, name: &str) {
        let allowed = tolerance * expected.abs().max(1.0);
        assert!((actual - expected).abs() <= allowed, "{name}: Rust {actual} / 正解 {expected}");
    }

    #[test]
    fn 画面側の正解と同じ結果になる() {
        let golden: Value = serde_json::from_str(include_str!("analyzer_golden.json")).unwrap();
        let got = measure_audio(&signal(), SAMPLE_RATE).unwrap().to_json();
        for key in ["levelDb", "peak", "headDb", "tailDb", "headSilence", "tailSilence", "introSec", "outroSec", "audibleSec"] {
            close(got[key].as_f64().unwrap(), golden[key].as_f64().unwrap(), 1e-3, key);
        }
        close(got["motion"]["drive"].as_f64().unwrap(), golden["motion"]["drive"].as_f64().unwrap(), 1e-3, "drive");
        close(got["motion"]["stepSeconds"].as_f64().unwrap(), golden["motion"]["stepSeconds"].as_f64().unwrap(), 1e-9, "stepSeconds");
        // 拍
        assert_eq!(got["beat"].is_null(), golden["beat"].is_null());
        if !golden["beat"].is_null() {
            close(got["beat"]["bpm"].as_f64().unwrap(), golden["beat"]["bpm"].as_f64().unwrap(), 1e-3, "bpm");
            close(got["beat"]["confidence"].as_f64().unwrap(), golden["beat"]["confidence"].as_f64().unwrap(), 1e-2, "confidence");
            for grid in ["head", "tail"] {
                for key in ["offset", "downbeat"] {
                    close(got["beat"][grid][key].as_f64().unwrap(), golden["beat"][grid][key].as_f64().unwrap(), 1e-3, key);
                }
            }
        }
        // 盛り上がりの入り
        let (a, b) = (got["motion"]["impacts"].as_array().unwrap(), golden["motion"]["impacts"].as_array().unwrap());
        assert_eq!(a.len(), b.len(), "盛り上がりの数");
        for (a, b) in a.iter().zip(b) {
            close(a["time"].as_f64().unwrap(), b["time"].as_f64().unwrap(), 1e-6, "impact.time");
            close(a["strength"].as_f64().unwrap(), b["strength"].as_f64().unwrap(), 1e-3, "impact.strength");
        }
        // 区間ごとの強さと帯域は、ほとんど同じ（三角関数の最後の桁の差で、数値が 1 つ違うことは許す）
        let decode = |text: &Value| -> Vec<u8> { base64_decode(text.as_str().unwrap()) };
        let (spectrum, expected) = (decode(&got["motion"]["spectrum"]), decode(&golden["motion"]["spectrum"]));
        assert_eq!(spectrum.len(), expected.len(), "帯域の数");
        let off = spectrum.iter().zip(&expected).filter(|(a, b)| a.abs_diff(**b) > 1).count();
        assert!(off * 100 <= spectrum.len(), "帯域が違う数: {off}/{}", spectrum.len());
        let (level, expected_level) = (decode(&got["motion"]["level"]), decode(&golden["motion"]["level"]));
        assert_eq!(level.len(), expected_level.len(), "区間の数");
        let floats = |bytes: &[u8]| -> Vec<f32> { bytes.chunks(4).map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect() };
        for (a, b) in floats(&level).iter().zip(floats(&expected_level)) {
            assert!((a - b).abs() < 1e-3, "区間の強さ: Rust {a} / 正解 {b}");
        }
    }

    fn base64_decode(text: &str) -> Vec<u8> {
        let value = |c: u8| match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' => 62,
            _ => 63,
        } as u32;
        let mut out = Vec::new();
        for chunk in text.as_bytes().chunks(4) {
            let n = chunk.iter().take_while(|c| **c != b'=').fold(0u32, |n, c| n << 6 | value(*c)) << (6 * (4 - chunk.iter().take_while(|c| **c != b'=').count()));
            let bytes = chunk.iter().take_while(|c| **c != b'=').count() * 6 / 8;
            for i in 0..bytes {
                out.push((n >> (16 - 8 * i)) as u8);
            }
        }
        out
    }

    #[test]
    fn 書き出した数の並びを画面側と同じ形で読み戻せる() {
        assert_eq!(base64(b"Man"), "TWFu");
        assert_eq!(base64(b"Ma"), "TWE=");
        assert_eq!(base64(b"M"), "TQ==");
        assert_eq!(base64_decode(&base64(&[1, 2, 3, 4, 5])), vec![1, 2, 3, 4, 5]);
    }

    #[test]
    fn 無音の曲は解析しない() {
        assert!(measure_audio(&[vec![0.0; 24000 * 5]], SAMPLE_RATE).is_none());
        assert!(measure_audio(&[], SAMPLE_RATE).is_none());
    }

    #[test]
    fn 解析結果の中身は画面側が読める項目をそろえている() {
        let json = measure_audio(&signal(), SAMPLE_RATE).unwrap().to_json();
        for key in ["levelDb", "peak", "headDb", "tailDb", "headSilence", "tailSilence", "introSec", "outroSec", "audibleSec", "beat", "motion"] {
            assert!(json.get(key).is_some(), "{key} が無い");
        }
        let spectrum = base64_decode(json["motion"]["spectrum"].as_str().unwrap());
        let level = base64_decode(json["motion"]["level"].as_str().unwrap());
        assert_eq!(spectrum.len() % SPECTRUM_BANDS, 0);
        assert_eq!(spectrum.len() / SPECTRUM_BANDS, level.len() / 4);
    }
}
