// Dpgk-Remix の DJ の技の試し音声。アプリと同じエンジン（src/player/djfxEngine.ts）と時間割（djfxPlan.ts）で、
// 2 曲のつなぎ目を作って m4a に書き出す。サーバーは読むだけ。ffmpeg が要る。
//   使い方：node --import tsx scripts/audio-check/djfx.ts <サーバーの URL> <技> <前の曲 ID> <次の曲 ID> <書き出す m4a>
//   技：buildup echoOut filterSwap backspin brake scratch reverbWash gate reverse impact
import { spawnSync } from "node:child_process";
import { unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { RATE, decode, fetchTrack, workDir } from "./common";
import { measureAudio, normalizedVolume, type AudioProfile } from "../../src/player/audioProfile";
import { FxEngine, type Technique } from "../../src/player/djfxEngine";
import { planTechnique, TECHNIQUE_LABELS, type FxSide } from "../../src/player/djfxPlan";

const [baseUrl, technique, idA, idB, output] = process.argv.slice(2);
if (!baseUrl || !technique || !idA || !idB || !output || !(technique in TECHNIQUE_LABELS)) {
  console.error("使い方：node --import tsx scripts/audio-check/djfx.ts <サーバーの URL> <技> <前の曲 ID> <次の曲 ID> <書き出す m4a>");
  console.error(`技：${Object.keys(TECHNIQUE_LABELS).join(" ")}`);
  process.exit(1);
}
const PLAY = 48000; // 鳴らす音（アプリの AudioContext と同じくらい）。計測は RATE（24 kHz、アプリと同じ）
const VOLUME = 0.7;
const BLOCK = 128; // AudioWorklet と同じ、1 回に計算するサンプル数

type Track = { left: Float32Array; right: Float32Array; profile: AudioProfile; side: FxSide };

async function load(id: string): Promise<Track> {
  const file = await fetchTrack(baseUrl, id);
  const measured = decode(file);
  const profile = measureAudio([measured.left, measured.right], RATE);
  if (!profile) throw new Error(`音が無い曲です（${id}）`);
  const result = spawnSync("ffmpeg", ["-nostdin", "-loglevel", "error", "-i", file, "-map", "0:a:0", "-f", "f32le", "-ac", "2", "-ar", String(PLAY), "-"],
    { maxBuffer: 1024 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(`ffmpeg で読めません: ${result.stderr.toString()}`);
  const all = new Float32Array(result.stdout.buffer, result.stdout.byteOffset, result.stdout.byteLength / 4);
  const n = all.length / 2;
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  for (let i = 0; i < n; i += 1) { left[i] = all[2 * i]; right[i] = all[2 * i + 1]; }
  const side: FxSide = {
    beat: profile.beat, headSilence: profile.headSilence, introSec: profile.introSec, outroSec: profile.outroSec,
    audibleSec: profile.audibleSec, drive: profile.motion.drive, impacts: profile.motion.impacts, duration: n / PLAY,
    level: profile.motion.level, stepSeconds: profile.motion.stepSeconds,
  };
  return { left, right, profile, side };
}

const a = await load(idA);
const b = await load(idB);
const plan = planTechnique(technique as Technique, a.side, b.side);
if (!plan) {
  console.error("この 2 曲には、この技を掛けられません（前の曲が短い・拍が読めないなど）");
  process.exit(1);
}
const tl = plan.timeline;
const engine = new FxEngine(PLAY);
// 切り替えの瞬間の 12 秒前（技がもっと前から始まるなら、その 5 秒前）から書き出す。前の曲は、アプリと同じく release の時刻に再生器を止める
const before = Math.max(12, 5 - Math.min(tl.fxStart, tl.toEntry));
const after = Math.max(9, tl.end + 3);
const length = Math.round((before + after) * PLAY);
const switchFrame = Math.round(before * PLAY);
const startFrame = switchFrame + Math.round((Math.min(tl.fxStart, tl.toEntry) - 0.3) * PLAY);
const releaseFrame = switchFrame + Math.round(plan.release * PLAY);
const entryFrame = switchFrame + Math.round(tl.toEntry * PLAY);
const offsetA = Math.round((plan.fromAt - before) * PLAY);
const offsetB = Math.round(plan.toStart * PLAY);
engine.command({ type: "volume", deck: 0, value: normalizedVolume(VOLUME, a.profile) }, 0);
engine.command({ type: "volume", deck: 1, value: 0 }, 0);
const outL = new Float32Array(length);
const outR = new Float32Array(length);
const deckA = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
const deckB = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
let started = false;
for (let f = 0; f + BLOCK <= length; f += BLOCK) {
  if (!started && f >= startFrame) {
    started = true;
    engine.command({ type: "volume", deck: 1, value: normalizedVolume(VOLUME, b.profile) }, f);
    engine.command({ type: "start", timeline: tl, from: 0, to: 1, switchFrame }, f);
  }
  for (let i = 0; i < BLOCK; i += 1) {
    const g = f + i;
    const live = !started || g < releaseFrame;
    deckA[0][i] = live ? a.left[offsetA + g] ?? 0 : 0;
    deckA[1][i] = live ? a.right[offsetA + g] ?? 0 : 0;
    deckB[0][i] = g >= entryFrame ? b.left[offsetB + g - entryFrame] ?? 0 : 0;
    deckB[1][i] = g >= entryFrame ? b.right[offsetB + g - entryFrame] ?? 0 : 0;
  }
  engine.process(f, [deckA, deckB], outL.subarray(f, f + BLOCK), outR.subarray(f, f + BLOCK));
}
const interleaved = new Float32Array(length * 2);
for (let i = 0; i < length; i += 1) { interleaved[2 * i] = outL[i]; interleaved[2 * i + 1] = outR[i]; }
const raw = join(workDir, "djfx.raw");
writeFileSync(raw, Buffer.from(interleaved.buffer));
const encoded = spawnSync("ffmpeg", ["-nostdin", "-loglevel", "error", "-y", "-f", "f32le", "-ar", String(PLAY), "-ac", "2", "-i", raw,
  "-c:a", "aac", "-b:a", "256k", output]);
unlinkSync(raw);
if (encoded.status !== 0) throw new Error(encoded.stderr.toString());
const f = (x: number) => x.toFixed(1);
console.log(`${TECHNIQUE_LABELS[tl.technique]}：切り替えは ${f(before)} 秒目（前の曲の ${f(plan.fromAt)} 秒）。次の曲は ${f(plan.toStart)} 秒目から。拍そろえ ${tl.beatLocked ? "あり" : "なし"}`);
