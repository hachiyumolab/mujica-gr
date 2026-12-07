// 再生（ストリーミング）の音質。端末ごとの設定。
// 細い回線でも途切れないように、サーバーで小さくした音声（AAC）を流せる。ダウンロードの品質（F25）とは別の設定。
import { useSyncExternalStore } from "react";
import { IS_PWA } from "../pwa";
import type { DownloadQuality } from "./smartDownload";

const KEY = "mujica.streamQuality";
// 外で使うことが多いスマホ・タブレット（指で操作する端末）の PWA は標準、パソコンは PWA でも元の音質から始める。
// 標準・省容量では曲の波形を計測しないので、パソコンを標準にすると、音量をそろえる機能や曲のつなぎが働かない
const DEFAULT: DownloadQuality = IS_PWA && window.matchMedia("(pointer: coarse)").matches ? "standard" : "original";

function read(): DownloadQuality {
  try {
    const saved = localStorage.getItem(KEY);
    return saved === "original" || saved === "standard" || saved === "saver" ? saved : DEFAULT;
  } catch {
    return DEFAULT;
  }
}

let current: DownloadQuality | null = null;
const listeners = new Set<() => void>();

export function getStreamQuality(): DownloadQuality {
  current ??= read();
  return current;
}

export function setStreamQuality(next: DownloadQuality) {
  current = next;
  try {
    localStorage.setItem(KEY, next);
  } catch {
    // 保存できない環境でも、開いている間は使える
  }
  listeners.forEach((listener) => listener());
}

export function useStreamQuality(): DownloadQuality {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getStreamQuality,
  );
}
