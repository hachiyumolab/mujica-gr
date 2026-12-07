// 再生（ストリーミング）の音質。端末ごとの設定。
// 細い回線でも途切れないように、サーバーで小さくした音声（AAC）を流せる。ダウンロードの品質（F25）とは別の設定。
import { useSyncExternalStore } from "react";
import { IS_PWA } from "../pwa";
import type { DownloadQuality } from "./smartDownload";

const KEY = "mujica.streamQuality";
// 外で使うことが多いスマホ向けの画面は標準、パソコンのアプリは元の音質から始める
const DEFAULT: DownloadQuality = IS_PWA ? "standard" : "original";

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

// サーバーから、小さくした音声を流す URL か
export function isSavingStream(src: string): boolean {
  return /\/api\/v1\/library\/tracks\/[^/?#]+\/audio\?quality=(standard|saver)$/.test(src);
}
