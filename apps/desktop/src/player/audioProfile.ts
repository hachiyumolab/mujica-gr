import { invoke, isTauri } from "@tauri-apps/api/core";

const BLOCK_SECONDS = 0.125;
const SILENCE_DB = -62;
const MIN_DB = -120;
const MAX_BYTES = 48 * 1024 * 1024;
const MAX_SECONDS = 15 * 60;
const MAX_PROFILES = 24;
const TARGET_LEVEL_DB = -20;
const HEADROOM_DB = -1;

export type AudioProfile = {
  levelDb: number;
  peak: number;
  headDb: number;
  tailDb: number;
  headSilence: number;
  tailSilence: number;
};

const gain = (db: number) => 10 ** (db / 20);
const level = (power: number) => Math.max(MIN_DB, 10 * Math.log10(power));
const mean = (powers: readonly number[]) => powers.reduce((sum, power) => sum + power, 0) / powers.length;

// チャンネルごとに二乗してから平均する。左右が逆位相でも音を無音と取り違えない。
// 無音と相対的に小さな区間を除いた RMS を使い、曲の中で音量を変え続けない。
export function measureAudio(channels: Float32Array[], sampleRate: number): AudioProfile | null {
  const length = channels[0]?.length ?? 0;
  if (!length || sampleRate <= 0) return null;
  const block = Math.max(1, Math.round(sampleRate * BLOCK_SECONDS));
  const powers: number[] = [];
  let peak = 0;
  for (let start = 0; start < length; start += block) {
    const end = Math.min(length, start + block);
    let power = 0;
    for (const samples of channels) {
      for (let i = start; i < end; i += 1) {
        const sample = samples[i];
        power += sample * sample;
        peak = Math.max(peak, Math.abs(sample));
      }
    }
    powers.push(power / ((end - start) * channels.length));
  }
  const audible = powers.filter((power) => level(power) >= SILENCE_DB);
  if (!audible.length) return null;
  // 音が出ている部分の平均からさらに 10 dB 小さい部分は代表音量に数えない。
  const gate = mean(audible) / 10;
  const active = audible.filter((power) => power >= gate);
  const first = powers.findIndex((power) => level(power) >= SILENCE_DB);
  let last = powers.length - 1;
  while (level(powers[last]) < SILENCE_DB) last -= 1;
  const edge = Math.round(0.75 / BLOCK_SECONDS);
  return {
    levelDb: level(mean(active)),
    peak,
    headDb: level(mean(powers.slice(first, Math.min(first + edge, last + 1)))),
    tailDb: level(mean(powers.slice(Math.max(first, last - edge + 1), last + 1))),
    headSilence: Math.min(3, first * BLOCK_SECONDS),
    tailSilence: Math.min(3, Math.max(0, (length - (last + 1) * block) / sampleRate)),
  };
}

// 大きい曲を下げ、小さい曲はヘッドルームと音量つまみの範囲内で上げる。
export function normalizedVolume(volume: number, profile: AudioProfile | null): number {
  if (!profile) return volume;
  const adjustment = Math.min(6, TARGET_LEVEL_DB - profile.levelDb);
  return Math.min(1, volume * gain(adjustment), gain(HEADROOM_DB) / profile.peak);
}

export function planCrossfade(from: AudioProfile, to: AudioProfile, fromVolume: number, toVolume: number) {
  const combinedEdgeDb = level(gain(from.tailDb) ** 2 + gain(to.headDb) ** 2);
  // 無音に近い曲間は短くする。はっきり音が重なる曲間は少し長くする。
  const fadeSeconds = Math.min(1.65, Math.max(0.65, 0.65 + (combinedEdgeDb + 42) / 29));
  // 次の曲が大きいときはゆっくり立ち上げ、小さいときは早めに聞こえるようにする。
  const balanceDb = to.headDb - from.tailDb + 20 * Math.log10((toVolume || 1) / (fromVolume || 1));
  return {
    fadeSeconds,
    shape: Math.min(1.65, Math.max(0.62, 2 ** (balanceDb / 32))),
    skipHead: Math.max(0, to.headSilence - 0.15),
    skipTail: Math.max(0, from.tailSilence - 0.15),
  };
}

export function crossfadeVolumes(progress: number, shape: number, fromLevel: number, toLevel: number, fromPeak: number, toPeak: number) {
  const angle = progress ** shape * Math.PI / 2;
  const from = fromLevel * Math.cos(angle);
  const to = toLevel * Math.sin(angle);
  // 2つの波形が同時に最も大きくなったときも、重ねた音が振り切れないようにする。
  const headroom = Math.max(1, from * fromPeak + to * toPeak);
  return { from: from / headroom, to: to / headroom };
}

async function readAudio(src: string, signal: AbortSignal): Promise<ArrayBuffer | null> {
  if (isTauri()) {
    const asset = /^(?:asset:\/\/localhost|https?:\/\/asset\.localhost)\/([^?#]+)$/.exec(src);
    if (asset) return invoke<ArrayBuffer>("local_audio_for_analysis", { path: decodeURIComponent(asset[1]) });
    const remote = /^(https?:\/\/[^?#]+)\/api\/v1\/library\/tracks\/([^/?#]+)\/audio$/.exec(src);
    if (remote) return invoke<ArrayBuffer>("mujica_audio_for_analysis", { baseUrl: remote[1], id: decodeURIComponent(remote[2]) });
  }
  const response = await fetch(src, { signal });
  if (!response.ok || !response.body || Number(response.headers.get("content-length")) > MAX_BYTES) return null;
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

export function loadAudioProfile(src: string, duration: number, signal: AbortSignal): Promise<AudioProfile | null> {
  if (!src || duration > MAX_SECONDS || typeof OfflineAudioContext === "undefined") return Promise.resolve(null);
  if (profiles.has(src)) return Promise.resolve(cachedProfile(src));
  // 先読みと選曲が重なっても、大きな音源を同時に何曲もデコードしない。
  const job = pending.then(async () => {
    if (signal.aborted) return null;
    if (profiles.has(src)) return cachedProfile(src);
    try {
      const data = await readAudio(src, signal);
      if (signal.aborted || !data || data.byteLength > MAX_BYTES) return null;
      const audio = await new OfflineAudioContext(1, 1, 24000).decodeAudioData(data);
      if (signal.aborted || audio.duration > MAX_SECONDS) return null;
      const channels = Array.from({ length: audio.numberOfChannels }, (_, index) => audio.getChannelData(index));
      const profile = measureAudio(channels, audio.sampleRate);
      if (!src.startsWith("blob:")) {
        if (profiles.size >= MAX_PROFILES) {
          const oldest = profiles.keys().next().value;
          if (oldest !== undefined) profiles.delete(oldest);
        }
        profiles.set(src, profile);
      }
      return profile;
    } catch {
      // 壊れた音源・未対応の形式・切断時も、元のプレーヤーでは通常どおり再生を試す。
      return null;
    }
  });
  pending = job;
  return job;
}
