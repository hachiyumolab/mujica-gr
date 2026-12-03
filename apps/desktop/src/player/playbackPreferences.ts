export type PlaybackPreferences = { transition: boolean; normalize: boolean };

const PLAYBACK_KEY = "mujica.playbackPreferences";
const ARTWORK_KEY = "mujica.playerArtworkBackground";
const ARTWORK_BLUR_KEY = "mujica.playerArtworkBlur";

// 弱めでもジャケットの輪郭をぼかし、既定値は従来の見え方に合わせる。
export const ARTWORK_BLUR_MIN = 6;
export const ARTWORK_BLUR_MAX = 72;
const ARTWORK_BLUR_DEFAULT = 38;

function clampArtworkBlur(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return ARTWORK_BLUR_DEFAULT;
  return Math.min(ARTWORK_BLUR_MAX, Math.max(ARTWORK_BLUR_MIN, Math.round(value)));
}

// 端末に保存した再生設定。初めて開いたときは今まで通りの音で再生する。
export function loadPlaybackPreferences(): PlaybackPreferences {
  try {
    const saved = JSON.parse(localStorage.getItem(PLAYBACK_KEY) ?? "null");
    return { transition: saved?.transition === true, normalize: saved?.normalize === true };
  } catch {
    return { transition: false, normalize: false };
  }
}

export function savePlaybackPreferences(value: PlaybackPreferences) {
  try {
    localStorage.setItem(PLAYBACK_KEY, JSON.stringify(value));
  } catch {
    // 保存できない環境でも、開いている間は適用する。
  }
}

// ジャケットの背景は初期状態で表示する。無効にした選択を端末に覚えておく。
export function loadPlayerArtworkBackground(): boolean {
  try {
    return localStorage.getItem(ARTWORK_KEY) !== "off";
  } catch {
    return true;
  }
}

export function savePlayerArtworkBackground(enabled: boolean) {
  try {
    localStorage.setItem(ARTWORK_KEY, enabled ? "on" : "off");
  } catch {
    // 保存できない環境でも、開いている間は適用する。
  }
}

export function loadPlayerArtworkBlur(): number {
  try {
    return clampArtworkBlur(JSON.parse(localStorage.getItem(ARTWORK_BLUR_KEY) ?? "null"));
  } catch {
    return ARTWORK_BLUR_DEFAULT;
  }
}

export function savePlayerArtworkBlur(blur: number) {
  try {
    localStorage.setItem(ARTWORK_BLUR_KEY, String(clampArtworkBlur(blur)));
  } catch {
    // 保存できない環境でも、開いている間は適用する。
  }
}
