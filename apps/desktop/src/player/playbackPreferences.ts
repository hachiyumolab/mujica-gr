export type PlaybackPreferences = { transition: boolean; normalize: boolean };

const PLAYBACK_KEY = "mujica.playbackPreferences";
const ARTWORK_KEY = "mujica.playerArtworkBackground";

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
