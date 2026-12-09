// サーバー（Rust）の解析が、この画面側の解析と同じ結果になることを確かめるための「正解」を作る。
// 使い方: apps/desktop で `node --import tsx scripts/dump-analysis-golden.ts > ../../server/src/analyzer_golden.json`
// 解析のやり方（audioProfile.ts・beat.ts・spectrum.ts）を変えたら、作り直して、サーバー側も同じに直す。
// 曲の作り方は、server/src/analyzer.rs のテストの signal() と同じにすること。
import { measureAudio } from "../src/player/audioProfile";
import { encodeProfile } from "../src/player/profileStore";

const SAMPLE_RATE = 24000;
const total = SAMPLE_RATE * 40;

function make(pan: number): Float32Array {
  const out = new Float32Array(total);
  for (let i = 0; i < total; i += 1) {
    const t = i / SAMPLE_RATE;
    if (t < 2 || t > 37) continue; // 始まりと終わりの無音
    const beat = t % 0.5; // 120 BPM
    const kick = Math.exp(-beat * 18) * Math.sin(2 * Math.PI * 55 * t);
    const tone = Math.sin(2 * Math.PI * (330 + 110 * pan) * t);
    const quiet = t < 20 ? 0.08 : 1; // 20 秒で盛り上がる
    const fade = t > 33 ? Math.max(0, (37 - t) / 4) : 1;
    out[i] = (0.6 * kick + 0.22 * tone) * quiet * fade;
  }
  return out;
}

const profile = measureAudio([make(0), make(1)], SAMPLE_RATE);
if (!profile) throw new Error("解析できませんでした");
process.stdout.write(encodeProfile(profile));
