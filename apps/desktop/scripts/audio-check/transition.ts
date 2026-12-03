// オートミックスのつなぎ目の検証。2 曲のつなぎ目を、アプリと同じ音量の上げ下げで合成し、
// 0.1 秒ごとの瞬間のラウドネスを並べて、音のへこみ・ふくらみ・途切れが無いかを見る。
//   使い方：node --import tsx scripts/audio-check/transition.ts <サーバーの URL> <前の曲 ID> <次の曲 ID>
import { RATE, decode, fetchTrack, median, momentaryLoudness } from "./common";
import { crossfadeVolumes, measureAudio, normalizedVolume, planCrossfade } from "../../src/player/audioProfile";

const [baseUrl, idA, idB] = process.argv.slice(2);
if (!baseUrl || !idA || !idB) {
  console.error("使い方：node --import tsx scripts/audio-check/transition.ts <サーバーの URL> <前の曲 ID> <次の曲 ID>");
  process.exit(1);
}
const VOLUME = 0.7;
const a = decode(await fetchTrack(baseUrl, idA));
const b = decode(await fetchTrack(baseUrl, idB));
const pa = measureAudio([a.left, a.right], RATE);
const pb = measureAudio([b.left, b.right], RATE);
if (!pa || !pb) throw new Error("音が無い曲です");
const va = normalizedVolume(VOLUME, pa);
const vb = normalizedVolume(VOLUME, pb);
const plan = planCrossfade(pa, pb, va, vb);
const f = (x: number) => x.toFixed(1);
console.log(`前の曲：終わりの無音 ${f(pa.tailSilence)} 秒／消え際 ${f(pa.outroSec)} 秒`);
console.log(`次の曲：始まりの無音 ${f(pb.headSilence)} 秒／しっかり鳴るまで ${f(pb.introSec)} 秒`);
console.log(`→ ${f(plan.fadeSeconds)} 秒重ねる（${plan.fromShape > 1 ? "前の曲が自分で消えていくのに合わせる" : "前の曲が急に終わるので短く"}）`);

// アプリと同じ：残りが「終わりの無音＋重ねる長さ」になったら重ね始め、次の曲は鳴り始めから流す
const durationA = a.left.length / RATE;
const mixStart = durationA - plan.skipTail - plan.fadeSeconds;
const PRE = 8;
const POST = 8;
const total = Math.round((PRE + plan.fadeSeconds + POST) * RATE);
const left = new Float32Array(total);
const right = new Float32Array(total);
const at = (x: Float32Array, k: number) => (k >= 0 && k < x.length ? x[k] : 0);
for (let i = 0; i < total; i += 1) {
  const t = i / RATE - PRE; // 重ね始めを 0 秒とする
  let ga = 0;
  let gb = 0;
  if (t < 0) ga = va;
  else if (t < plan.fadeSeconds) {
    const v = crossfadeVolumes(t / plan.fadeSeconds, plan.shape, va, vb, pa.peak, pb.peak, plan.fromShape);
    ga = v.from;
    gb = v.to;
  } else gb = vb;
  const ka = Math.round((mixStart + t) * RATE);
  const kb = Math.round((plan.skipHead + t) * RATE);
  left[i] = ga * at(a.left, ka) + (t >= 0 ? gb * at(b.left, kb) : 0);
  right[i] = ga * at(a.right, ka) + (t >= 0 ? gb * at(b.right, kb) : 0);
}

const points = momentaryLoudness(left, right).map((p) => ({ t: p.t - PRE, lufs: p.lufs }));
const before = median(points.filter((p) => p.t >= -6 && p.t < -0.4 && p.lufs > -70).map((p) => p.lufs));
const after = median(points.filter((p) => p.t >= plan.fadeSeconds + 1 && p.t <= plan.fadeSeconds + 6 && p.lufs > -70).map((p) => p.lufs));
console.log(`\n前の曲の終わり近く ${f(before)} LUFS ／ 次の曲の始まり近く ${f(after)} LUFS`);
console.log("時刻（重ね始めが 0 秒）と、瞬間のラウドネス：");
for (const p of points) {
  if (p.t < -2.5 || p.t > plan.fadeSeconds + 4 || Math.abs((p.t * 10) % 5) > 0.6) continue;
  const mark = p.t >= 0 && p.t <= plan.fadeSeconds ? "重ね中" : "      ";
  console.log(`${p.t.toFixed(1).padStart(5)} 秒 ${mark} ${p.lufs.toFixed(1).padStart(6)} LUFS ${"#".repeat(Math.max(0, Math.round((p.lufs + 60) / 2)))}`);
}
console.log("見かた：重ね中に、前後の両方より大きく下がる（へこみ）・上がる（ふくらみ）ところが無ければよい。次の曲の始まりがもともと静かなら、そこへなめらかに下がっていけばよい");
