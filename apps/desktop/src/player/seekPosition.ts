// バーの上の横位置（画面の座標）が、曲の何秒目かを返す。バーの外は、端の値にする。
export function seekPositionAt(x: number, left: number, width: number, max: number): number {
  return width > 0 ? Math.min(1, Math.max(0, (x - left) / width)) * max : 0;
}
