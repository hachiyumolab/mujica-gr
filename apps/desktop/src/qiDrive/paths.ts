import { t } from "../i18n";
// Qi Drive 内のパスを扱う小さな関数。
// パスは `/` 区切りの相対パスで、保存ルートは空文字で表す（Qi Drive と同じ）。

// フォルダ（dir）の中の名前（name）のパスを作る。
export function joinPath(dir: string, name: string): string {
  return dir ? `${dir}/${name}` : name;
}

// 1つ上のフォルダのパス。ルートなら空文字のまま。
export function parentPath(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? "" : path.slice(0, i);
}

// パンくずの1つ分：表示名と、そこへ戻るためのパス。
export type Crumb = { label: string; path: string };

// 現在のパスまでの道筋を作る（先頭はルート）。前後や連続する `/` は無視する。
export function breadcrumbs(path: string): Crumb[] {
  const crumbs: Crumb[] = [{ label: t("path.root"), path: "" }];
  let acc = "";
  for (const part of path.split("/").filter(Boolean)) {
    acc = joinPath(acc, part);
    crumbs.push({ label: part, path: acc });
  }
  return crumbs;
}

// バイト数を読みやすい表示にする（例：1536 → "1.5 KB"）。不明（null）は "—"。
export function formatSize(bytes: number | null): string {
  if (bytes === null || bytes < 0) return "—";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = unit === 0 ? 0 : 1;
  return `${value.toFixed(digits)} ${units[unit]}`;
}

// 取り込める音声ファイルの拡張子（端末のファイル選択の絞り込みにも使う）。
export const AUDIO_EXTENSIONS = ["flac", "mp3", "m4a", "aac", "ogg", "opus", "wav", "alac"];

// 名前の拡張子から、音声ファイルかどうかを決める（大文字・小文字は区別しない）。
export function isAudioFile(name: string): boolean {
  const i = name.lastIndexOf(".");
  if (i <= 0) return false;
  return AUDIO_EXTENSIONS.includes(name.slice(i + 1).toLowerCase());
}
