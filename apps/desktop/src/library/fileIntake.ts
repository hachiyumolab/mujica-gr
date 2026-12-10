// 画面に落とした（または選んだ）ものから、追加する音声ファイルを集める。
import { isAudioFile } from "../qiDrive/paths.ts";

// 1 曲の大きさの上限（端末への追加とサーバーへのアップロードで同じ）
export const MAX_TRACK_BYTES = 512 * 1024 * 1024;

/** 追加できる音声ファイルか（隠しファイルは除く） */
export const isAddable = (file: { name: string; size: number }): boolean =>
  !file.name.startsWith(".") && isAudioFile(file.name) && file.size > 0 && file.size <= MAX_TRACK_BYTES;

// フォルダの中を読む（readEntries は、一度に全部は返さないので、空になるまで繰り返す）
async function walk(entry: FileSystemEntry, out: File[]): Promise<void> {
  if (entry.isFile) {
    const file = await new Promise<File | null>((resolve) => (entry as FileSystemFileEntry).file(resolve, () => resolve(null)));
    if (file) out.push(file);
    return;
  }
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve) => reader.readEntries(resolve, () => resolve([])));
    if (batch.length === 0) return;
    for (const child of batch) await walk(child, out);
  }
}

/**
 * 落とされたもの（ファイルとフォルダ）から、音声ファイルを集める。
 * DataTransfer の中身は drop の処理を抜けると読めなくなるので、呼んだ時点で入口を取り出してから、非同期に読む。
 */
export function droppedAudioFiles(data: DataTransfer): Promise<File[]> {
  const entries: FileSystemEntry[] = [];
  const loose: File[] = [];
  for (const item of Array.from(data.items ?? [])) {
    if (item.kind !== "file") continue;
    const entry = item.webkitGetAsEntry?.();
    if (entry) entries.push(entry);
    else {
      const file = item.getAsFile();
      if (file) loose.push(file);
    }
  }
  return (async () => {
    const out = [...loose];
    for (const entry of entries) await walk(entry, out);
    return out.filter(isAddable).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  })();
}
