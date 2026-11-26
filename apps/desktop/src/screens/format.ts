// 画面に出す数や長さの書き方をそろえる小さな関数（format.test.ts でテスト）。
import { parseTimestamp } from "./browse";

// 件数を 3 けたごとに区切る（例：1234 → "1,234"）。読みやすさのため、桁の多い数だけ区切りが入る
export function formatCount(n: number): string {
  return Math.max(0, Math.round(n)).toLocaleString("ja-JP");
}

// 曲の長さの合計を「1時間 5分」「31分」のように表す（1 分未満は「1分未満」）
export function formatTotal(sec: number): string {
  if (sec > 0 && sec < 60) return "1分未満";
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}分`;
  const hours = Math.floor(min / 60);
  const rest = min % 60;
  return rest === 0 ? `${hours}時間` : `${hours}時間 ${rest}分`;
}

// 見出しの補足（「12 曲 ・ 48分」）。曲が無ければ「0 曲」だけ
export function formatTrackSummary(count: number, totalSec: number): string {
  return count === 0 ? "0 曲" : `${formatCount(count)} 曲 ・ ${formatTotal(totalSec)}`;
}

// ビットレートの表示（例：320 → "320 kbps"）。分からなければ「—」
export function formatBitrate(kbps: number | null): string {
  return kbps === null ? "—" : `${formatCount(kbps)} kbps`;
}

// サンプリング周波数の表示（例：44100 → "44.1 kHz"、96000 → "96 kHz"）。分からなければ「—」
export function formatSampleRate(hz: number | null): string {
  if (hz === null) return "—";
  const khz = hz / 1000;
  return `${Number.isInteger(khz) ? khz : khz.toFixed(1)} kHz`;
}

// 追加した日時の表示（例：「2026/11/24」）。端末の時刻に直して日付だけ出す。読めなければ「—」
export function formatAddedDate(text: string): string {
  const ms = parseTimestamp(text);
  if (ms === null) return "—";
  const d = new Date(ms);
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}
