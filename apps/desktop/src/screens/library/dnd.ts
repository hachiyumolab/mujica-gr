// 曲のドラッグ（曲の表 → サイドバーのプレイリスト）で受け渡す中身。
// 専用の種類（MIME）で曲 ID を渡すので、ほかの物（文字やファイル）を落としても曲として扱わない。
// ドラッグの途中（dragover）では中身を読めない決まりなので、「曲か」は種類だけで見分け、中身は落としたときに読む。
export const TRACKS_MIME = "application/x-mujica-tracks";

// ドラッグを始めるときに、曲 ID と、ドラッグ中に見せる文字（曲名や「3 曲」）を入れる
export function setDragTracks(dt: DataTransfer, ids: string[], label: string): void {
  dt.effectAllowed = "copyMove";
  dt.setData(TRACKS_MIME, JSON.stringify(ids));
  dt.setData("text/plain", label);
}

// 曲をドラッグしているか（途中でも分かる）
export function isDraggingTracks(dt: DataTransfer): boolean {
  return [...dt.types].includes(TRACKS_MIME);
}

// 落とした曲の ID を読む。曲でなければ空
export function readDragTracks(dt: DataTransfer): string[] {
  try {
    const parsed: unknown = JSON.parse(dt.getData(TRACKS_MIME) || "[]");
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}
