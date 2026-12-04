const THEME_KEY = "mujica.theme";

// 配色と明るさは別々に選ぶ。OS に追従する場合も配色は維持する。
export const THEMES = {
  standard: "標準",
  nebula: "Nebula",
  latte: "ラテ",
  terminal: "Terminal",
  ocean: "オーシャン",
  forest: "フォレスト",
} as const;

export type Theme = keyof typeof THEMES;
export type ThemeTone = "light" | "dark";
export type ThemeAppearance = "system" | ThemeTone;
export type ThemePref = { theme: Theme; appearance: ThemeAppearance };
export const THEME_CHOICES = Object.keys(THEMES) as Theme[];

export function loadThemePref(): ThemePref {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "light" || saved === "dark") return { theme: "standard", appearance: saved };
    // 以前のテーマを選んでいた場合は、配色も明るさもそのまま引き継ぐ。
    if (saved === "terminal" || saved === "forest") return { theme: saved, appearance: "dark" };
    if (saved === "latte" || saved === "ocean") return { theme: saved, appearance: "light" };
    if (saved) {
      const pref = JSON.parse(saved) as Partial<ThemePref> | null;
      if (pref?.theme && THEME_CHOICES.includes(pref.theme)) {
        const appearance = pref.appearance === "light" || pref.appearance === "dark" ? pref.appearance : "system";
        return { theme: pref.theme, appearance };
      }
    }
  } catch {
    // 読めない環境では OS の設定に従う。
  }
  return { theme: "standard", appearance: "system" };
}

export function saveThemePref(pref: ThemePref): void {
  try {
    localStorage.setItem(THEME_KEY, JSON.stringify(pref));
  } catch {
    // 保存できない環境でも、この回の切り替えは反映する。
  }
}
