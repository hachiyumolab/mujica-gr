// 再生の順番を決める小さな関数。画面（Library.tsx）から使う。
// 戻り値の null は「その方向には曲がない」（一覧の端）を表す。

// 次の曲の添字を返す。何も選ばれていない（i < 0）なら先頭。端なら null。
export function nextIndex(i: number, length: number): number | null {
  if (length <= 0) return null;
  if (i < 0) return 0;
  return i + 1 < length ? i + 1 : null;
}

// 前の曲の添字を返す。何も選ばれていない（i < 0）や先頭なら null。
export function prevIndex(i: number, length: number): number | null {
  if (length <= 0 || i <= 0) return null;
  return Math.min(i, length) - 1;
}

// 秒を「分:秒」の表示にする（例：214 → "3:34"）。負の値は 0 とみなす。
export function formatTime(sec: number): string {
  const total = Math.max(0, Math.floor(sec));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}
