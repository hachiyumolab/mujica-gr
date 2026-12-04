// transition：曲と曲をつなぐか（オートミックスか Dpgk-Remix）。remix：つなぐときに、拍を読んでつなぐか（Dpgk-Remix）
export type PlaybackPreferences = { transition: boolean; remix: boolean; normalize: boolean };

/** 曲のつなぎ方。オフ（曲ごとに区切る）／オートミックス（音量と無音を測ってつなぐ）／Dpgk-Remix（拍と小節を読んでつなぐ） */
export type MixMode = "off" | "automix" | "remix";
export const MIX_MODES: { value: MixMode; label: string; description: string }[] = [
  { value: "off", label: "オフ", description: "曲ごとに区切って流します。" },
  { value: "automix", label: "AutoMix", description: "曲の終わりと次の曲の始まりの音量・無音を測って、重ね方を曲ごとに変えてなめらかにつなぎます。" },
  { value: "remix", label: "Dpgk-Remix", description: "曲の拍と小節を読んで、DJ のようにつなぎます。テンポが近ければ小節の頭をそろえて重ね、遠ければ小節の頭で切り替えます。拍が読めない曲は AutoMix でつなぎます。" },
];

export function mixModeOf(preferences: PlaybackPreferences): MixMode {
  if (!preferences.transition) return "off";
  return preferences.remix ? "remix" : "automix";
}

/** つなぎ方を変える。オフにしても Remix を選んでいたことは覚えない（次にオンにするときは、選んだほうになる） */
export function withMixMode(preferences: PlaybackPreferences, mode: MixMode): PlaybackPreferences {
  return { ...preferences, transition: mode !== "off", remix: mode === "remix" };
}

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
    // 前の版で保存した設定（remix が無い）は、オン → オートミックス、オフ → オフとして読む
    return { transition: saved?.transition === true, remix: saved?.remix === true, normalize: saved?.normalize === true };
  } catch {
    return { transition: false, remix: false, normalize: false };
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
