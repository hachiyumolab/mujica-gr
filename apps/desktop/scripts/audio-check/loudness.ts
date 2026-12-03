// 音量のそろえ（ノーマライズ）の検証。曲ごとの元のラウドネスに、アプリが掛ける補正を足して、曲どうしの差がどれだけ縮むかを出す。
//   使い方：node --import tsx scripts/audio-check/loudness.ts <サーバーの URL> <曲 ID> <曲 ID> ...
//   （apps/desktop で実行。曲 ID はサーバーの曲一覧の id）
import { RATE, decode, fetchTrack, integratedLoudness } from "./common";
import { measureAudio, normalizedVolume } from "../../src/player/audioProfile";

const [baseUrl, ...ids] = process.argv.slice(2);
if (!baseUrl || ids.length < 2) {
  console.error("使い方：node --import tsx scripts/audio-check/loudness.ts <サーバーの URL> <曲 ID> <曲 ID> ...");
  process.exit(1);
}
const VOLUME = 0.7; // 音量つまみ（はじめの値）

const rows: { id: string; before: number; after: number; gainDb: number }[] = [];
for (const id of ids) {
  const path = await fetchTrack(baseUrl, id);
  const { left, right } = decode(path);
  const profile = measureAudio([left, right], RATE);
  if (!profile) {
    console.log(`${id}：音が無いので飛ばします`);
    continue;
  }
  const gainDb = 20 * Math.log10(normalizedVolume(VOLUME, profile) / VOLUME);
  const before = integratedLoudness(path);
  rows.push({ id, before, after: before + gainDb, gainDb });
  console.log(`${id}：元 ${before.toFixed(1)} LUFS → 補正 ${gainDb >= 0 ? "+" : ""}${gainDb.toFixed(1)} dB → ${(before + gainDb).toFixed(1)} LUFS`);
}
const spread = (xs: number[]) => Math.max(...xs) - Math.min(...xs);
const sd = (xs: number[]) => {
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length);
};
console.log(`\n一番大きい曲と小さい曲の差：元 ${spread(rows.map((r) => r.before)).toFixed(1)} LU → 補正後 ${spread(rows.map((r) => r.after)).toFixed(1)} LU`);
console.log(`散らばり（標準偏差）：元 ${sd(rows.map((r) => r.before)).toFixed(1)} LU → 補正後 ${sd(rows.map((r) => r.after)).toFixed(1)} LU`);
console.log("目安：人が大きさの違いに気づくのは 1〜2 LU から");
