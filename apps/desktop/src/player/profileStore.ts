// 曲の解析結果を、サーバーに置いて使い回す。
// 解析は曲をまるごと読んで計算するので、細い回線では時間がかかる。どこかの端末で一度解析したら、結果（数百 KB まで）を
// サーバーに置き、ほかの端末や次の再生では、それを受け取るだけで光の演出と曲のつなぎを始められるようにする。
import { invoke, isTauri } from "@tauri-apps/api/core";
import type { AudioProfile, Impact } from "./audioProfile";
import type { Beat, BeatGrid } from "./beat";
import { SPECTRUM_BANDS } from "./spectrum";

// 解析のやり方の番号。measureAudio の結果の意味や形を変えたら、必ず上げる（古いやり方の結果を使わないように）
export const ANALYSIS_VERSION = 1;

// サーバーの曲の音声 URL（…/api/v1/library/tracks/<曲ID>/audio。後ろに音質の指定が付くこともある）
const SERVER_AUDIO = /^(https?:\/\/[^?#]+)\/api\/v1\/library\/tracks\/([^/?#]+)\/audio(\?[^#]*)?$/;

export type ServerAudio = { base: string; id: string; original: boolean };

/** 音声の URL が、サーバーのどの曲か。original は元の音質で読んでいるか（小さくした音声ではないか） */
export function serverAudioOf(src: string): ServerAudio | null {
  const match = SERVER_AUDIO.exec(src);
  if (!match) return null;
  try {
    return { base: match[1], id: decodeURIComponent(match[2]), original: !match[3] };
  } catch {
    return null;
  }
}

// ===== 書き出しと読み込み =====
// 数の並びは、そのままの並び（リトルエンディアン）を Base64 にして小さく送る。

function toBase64(bytes: Uint8Array): string {
  let text = "";
  const CHUNK = 0x8000; // 一度に文字にする量（大きすぎると、関数の引数の数の上限を超える）
  for (let i = 0; i < bytes.length; i += CHUNK) text += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(text);
}

function fromBase64(text: unknown): Uint8Array | null {
  if (typeof text !== "string") return null;
  try {
    const binary = atob(text);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

function floatsOf(text: unknown): Float32Array | null {
  const bytes = fromBase64(text);
  if (!bytes || bytes.length % 4 !== 0) return null;
  const floats = new Float32Array(bytes.buffer, 0, bytes.length / 4);
  return floats.every(Number.isFinite) ? floats : null;
}

/** 解析結果を、サーバーに置く形（JSON の文字列）にする */
export function encodeProfile(profile: AudioProfile): string {
  const { motion, ...rest } = profile;
  return JSON.stringify({
    ...rest,
    motion: {
      stepSeconds: motion.stepSeconds,
      drive: motion.drive,
      impacts: motion.impacts,
      level: toBase64(new Uint8Array(motion.level.buffer, motion.level.byteOffset, motion.level.byteLength)),
      bass: toBase64(new Uint8Array(motion.bass.buffer, motion.bass.byteOffset, motion.bass.byteLength)),
      spectrum: toBase64(motion.spectrum),
    },
  });
}

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const isGrid = (value: unknown): value is BeatGrid => isRecord(value) && isNumber(value.offset) && isNumber(value.downbeat);
const isBeat = (value: unknown): value is Beat =>
  isRecord(value) && isNumber(value.bpm) && isNumber(value.confidence) && isGrid(value.head) && isGrid(value.tail);
const isImpact = (value: unknown): value is Impact => isRecord(value) && isNumber(value.time) && isNumber(value.strength);

/** サーバーから受け取った解析結果を読む。形が合わないもの（壊れた・別のやり方のもの）は null */
export function decodeProfile(text: string): AudioProfile | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(data) || !isRecord(data.motion)) return null;
  const numbers = ["levelDb", "peak", "headDb", "tailDb", "headSilence", "tailSilence", "introSec", "outroSec", "audibleSec"] as const;
  if (!numbers.every((key) => isNumber(data[key]))) return null;
  if (data.beat !== null && !isBeat(data.beat)) return null;
  const { motion } = data;
  if (!isNumber(motion.stepSeconds) || motion.stepSeconds <= 0 || !isNumber(motion.drive)) return null;
  if (!Array.isArray(motion.impacts) || !motion.impacts.every(isImpact)) return null;
  const level = floatsOf(motion.level);
  const bass = floatsOf(motion.bass);
  const spectrum = fromBase64(motion.spectrum);
  if (!level || !bass || !spectrum || level.length !== bass.length || spectrum.length % SPECTRUM_BANDS !== 0) return null;
  return {
    levelDb: data.levelDb as number,
    peak: data.peak as number,
    headDb: data.headDb as number,
    tailDb: data.tailDb as number,
    headSilence: data.headSilence as number,
    tailSilence: data.tailSilence as number,
    introSec: data.introSec as number,
    outroSec: data.outroSec as number,
    audibleSec: data.audibleSec as number,
    beat: data.beat as Beat | null,
    motion: { stepSeconds: motion.stepSeconds, level, bass, spectrum, drive: motion.drive, impacts: motion.impacts },
  };
}

// ===== サーバーとのやりとり =====

const analysisUrl = (server: ServerAudio) =>
  `${server.base}/api/v1/library/tracks/${encodeURIComponent(server.id)}/analysis?v=${ANALYSIS_VERSION}`;

/** サーバーに置いてある解析結果を読む。まだ無い・形が合わないときは null。通信の失敗は例外 */
export async function readStoredProfile(server: ServerAudio, signal: AbortSignal): Promise<AudioProfile | null> {
  let text: string | null;
  if (isTauri()) {
    // デスクトップでは、画面から直接読むと CORS で断られることがあるので、Rust 側を通す
    text = await invoke<string | null>("mujica_stored_analysis", { baseUrl: server.base, id: server.id, version: ANALYSIS_VERSION });
  } else {
    const response = await fetch(analysisUrl(server), { signal });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`analysis read failed: ${response.status}`);
    text = await response.text();
  }
  return text ? decodeProfile(text) : null;
}

// ===== 端末に保存した曲と一緒に置く解析結果 =====
// 保存した曲は、電波が無くても聴ける。解析結果も端末に置いておけば、そのときも光の演出とつなぎが動く。

// 端末に保存した曲のファイル（…/offline/<曲ID>.<拡張子>）から、曲 ID を取り出す
const LOCAL_AUDIO = /^(?:asset:\/\/localhost|https?:\/\/asset\.localhost)\/([^?#]+)$/;

export function localTrackIdOf(src: string): string | null {
  const match = LOCAL_AUDIO.exec(src);
  if (!match) return null;
  try {
    const name = decodeURIComponent(match[1]).split(/[\\/]/).pop() ?? "";
    const id = name.split(".")[0];
    return /^[A-Za-z0-9_-]+$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

/** 端末に置いた解析結果を読む（デスクトップ版だけ）。無い・形が合わないときは null */
export async function readKeptProfile(src: string): Promise<AudioProfile | null> {
  const id = localTrackIdOf(src);
  if (!id || !isTauri()) return null;
  const text = await invoke<string | null>("mujica_kept_analysis", { id, version: ANALYSIS_VERSION });
  return text ? decodeProfile(text) : null;
}

/** 曲を端末に保存したあとに呼ぶ。サーバーにある解析結果を、保存した曲と一緒に端末に置く。サーバーにまだ無ければ何もしない */
export async function keepStoredProfile(baseUrl: string, id: string): Promise<void> {
  if (!isTauri()) return;
  const text = await invoke<string | null>("mujica_stored_analysis", { baseUrl, id, version: ANALYSIS_VERSION });
  // 読めない形のものは置かない（読む側で捨てることになるので）
  if (text && decodeProfile(text)) await invoke("mujica_keep_analysis", { id, version: ANALYSIS_VERSION, body: text });
}

/** 解析結果をサーバーに置く。置けなくても再生には関係ないので、失敗は呼んだ側で無視してよい */
export async function storeProfile(server: ServerAudio, profile: AudioProfile): Promise<void> {
  const body = encodeProfile(profile);
  if (isTauri()) {
    await invoke("mujica_store_analysis", { baseUrl: server.base, id: server.id, version: ANALYSIS_VERSION, body });
    return;
  }
  const response = await fetch(analysisUrl(server), { method: "PUT", headers: { "Content-Type": "application/json" }, body });
  if (!response.ok) throw new Error(`analysis store failed: ${response.status}`);
}
