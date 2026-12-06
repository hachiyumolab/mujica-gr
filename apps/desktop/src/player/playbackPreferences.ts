import { t } from "../i18n";

// transition：曲と曲をつなぐか（オートミックスか Dpgk-Remix）。remix：つなぐときに、拍を読んでつなぐか（Dpgk-Remix）
export type PlaybackPreferences = { transition: boolean; remix: boolean; normalize: boolean };

/** 曲のつなぎ方。オフ（曲ごとに区切る）／オートミックス（音量と無音を測ってつなぐ）／Dpgk-Remix（拍と小節を読んでつなぐ） */
export type MixMode = "off" | "automix" | "remix";
export const MIX_MODES: readonly MixMode[] = ["off", "automix", "remix"];

/** つなぎ方の名前。AutoMix と Dpgk-Remix は固有の名前なので、どの言語でも同じ */
export function mixModeLabel(mode: MixMode): string {
  return mode === "off" ? t("mix.off") : mode === "automix" ? "AutoMix" : "Dpgk-Remix";
}

/** つなぎ方の説明（今の言語で） */
export function mixModeDescription(mode: MixMode): string {
  return t(`mix.${mode}.description`);
}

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
