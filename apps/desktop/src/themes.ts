const THEME_KEY = "mujica.theme";

// 設定の一覧と、共通の明るい／暗い部品の切り替えに使う。
export const THEMES = {
  light: { label: "ライト", tone: "light" },
  dark: { label: "ダーク", tone: "dark" },
  latte: { label: "ラテ", tone: "light" },
  terminal: { label: "Terminal", tone: "dark" },
  ocean: { label: "オーシャン", tone: "light" },
  forest: { label: "フォレスト", tone: "dark" },
} as const;

export type Theme = keyof typeof THEMES;
export type ThemePref = "system" | Theme;

export const THEME_CHOICES: ThemePref[] = ["system", ...Object.keys(THEMES) as Theme[]];

export function loadThemePref(): ThemePref {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved && Object.prototype.hasOwnProperty.call(THEMES, saved)) return saved as Theme;
  } catch {
    // 読めない環境では OS の設定に従う。
  }
  return "system";
}

export function saveThemePref(pref: ThemePref): void {
  try {
    if (pref === "system") localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, pref);
  } catch {
    // 保存できない環境でも、この回の切り替えは反映する。
  }
}
