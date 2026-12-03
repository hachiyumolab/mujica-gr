// 音の検証の道具で共通に使うもの。サーバーから曲を読む（読むだけ）・ffmpeg で波形にする・ラウドネスを測る。
// ffmpeg が要る（Mac なら Homebrew の ffmpeg）。サーバーには何も書かない。
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const RATE = 24000; // アプリが計測に使うのと同じ（OfflineAudioContext の 24 kHz）

export const workDir = mkdtempSync(join(tmpdir(), "mujica-audio-check-"));

// サーバーの曲を一時フォルダに取ってくる（読むだけ）
export async function fetchTrack(baseUrl: string, id: string): Promise<string> {
  const response = await fetch(`${baseUrl.replace(/\/+$/, "")}/api/v1/library/tracks/${encodeURIComponent(id)}/audio`);
  if (!response.ok) throw new Error(`曲を読めません（${id}、HTTP ${response.status}）`);
  const path = join(workDir, `${id}.audio`);
  writeFileSync(path, Buffer.from(await response.arrayBuffer()));
  return path;
}

// 音声ファイルを、左右の波形（-1〜1 の数の並び）にする
export function decode(path: string): { left: Float32Array; right: Float32Array } {
  const result = spawnSync("ffmpeg", ["-nostdin", "-loglevel", "error", "-i", path, "-map", "0:a:0", "-f", "f32le", "-ac", "2", "-ar", String(RATE), "-"], {
    maxBuffer: 1024 * 1024 * 1024,
  });
  if (result.status !== 0) throw new Error(`ffmpeg で読めません: ${result.stderr.toString()}`);
  const all = new Float32Array(result.stdout.buffer, result.stdout.byteOffset, result.stdout.byteLength / 4);
  const n = all.length / 2;
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    left[i] = all[2 * i];
    right[i] = all[2 * i + 1];
  }
  return { left, right };
}

// 曲全体のラウドネス（統合ラウドネス、LUFS）。放送・配信で標準の測り方（EBU R128）
export function integratedLoudness(path: string): number {
  const result = spawnSync("ffmpeg", ["-nostdin", "-hide_banner", "-i", path, "-map", "0:a:0", "-af", "ebur128", "-f", "null", "-"]);
  const lines = result.stderr.toString().split("\n").filter((line) => /^\s+I:/.test(line));
  return Number(lines.at(-1)?.trim().split(/\s+/)[1]);
}

// 左右の波形から、0.1 秒ごとの「瞬間のラウドネス」（0.4 秒の窓、LUFS）を測る
export function momentaryLoudness(left: Float32Array, right: Float32Array): { t: number; lufs: number }[] {
  const interleaved = new Float32Array(left.length * 2);
  for (let i = 0; i < left.length; i += 1) {
    interleaved[2 * i] = left[i];
    interleaved[2 * i + 1] = right[i];
  }
  const raw = join(workDir, `mix-${Date.now()}.raw`);
  const log = `${raw}.txt`;
  writeFileSync(raw, Buffer.from(interleaved.buffer));
  spawnSync("ffmpeg", ["-nostdin", "-hide_banner", "-f", "f32le", "-ar", String(RATE), "-ac", "2", "-i", raw,
    "-af", `ebur128=metadata=1,ametadata=mode=print:key=lavfi.r128.M:file=${log}`, "-f", "null", "-"]);
  const points: { t: number; lufs: number }[] = [];
  let t: number | null = null;
  for (const line of readFileSync(log, "utf8").split("\n")) {
    const time = /pts_time:([\d.]+)/.exec(line);
    if (time) t = Number(time[1]);
    const value = /lavfi\.r128\.M=(-?[\d.]+)/.exec(line);
    if (value && t !== null) points.push({ t, lufs: Number(value[1]) });
  }
  return points;
}

export const median = (xs: number[]) => {
  const sorted = [...xs].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};
