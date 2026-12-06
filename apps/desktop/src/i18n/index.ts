// 多言語化（i18n）の仕組み。依存を足さない軽い作り。
// ・訳の表は messages/ に言語ごとにある。日本語（ja.ts）が元で、ほかの言語は同じキーをすべて持つ（足りなければ型エラー）。
// ・言語は設定で選ぶ。初期値は「システムの言語」で、OS の言語からいちばん近い言語を選ぶ（どれにも合わなければ英語）。
// ・画面は useI18n() で今の言語を受け取り、言語が変わると描き直す。部品の外（通知の文など）は t() をそのまま呼んでよい。
import { useSyncExternalStore } from "react";
import { MESSAGES, type Message, type MessageKey } from "./messages";

// 選べる言語。名前は、その言語自身での呼び方（選ぶ人が読めるように）
export const LANGUAGES = [
  { code: "ja", name: "日本語" },
  { code: "en", name: "English" },
  { code: "zh-Hans", name: "简体中文" },
  { code: "zh-Hant", name: "繁體中文" },
  { code: "ko", name: "한국어" },
  { code: "de", name: "Deutsch" },
  { code: "fr", name: "Français" },
  { code: "it", name: "Italiano" },
  { code: "es", name: "Español" },
  { code: "pt-BR", name: "Português (Brasil)" },
  { code: "ru", name: "Русский" },
  { code: "id", name: "Bahasa Indonesia" },
  { code: "th", name: "ไทย" },
  { code: "vi", name: "Tiếng Việt" },
] as const;
export type Locale = (typeof LANGUAGES)[number]["code"];
export type LanguagePreference = "system" | Locale;

const STORAGE_KEY = "mujica.language";
const FALLBACK: Locale = "en"; // OS の言語がどれにも合わないとき
const SUPPORTED = new Set<string>(LANGUAGES.map((l) => l.code));

/** OS（ブラウザー）の言語の並びから、選べる言語のうちいちばん近いものを選ぶ */
export function resolveLocale(languages: readonly string[]): Locale {
  for (const raw of languages) {
    const tag = raw.toLowerCase();
    const base = tag.split("-")[0];
    if (base === "zh") {
      // 繁体字：zh-Hant・台湾・香港・マカオ。それ以外の中国語は簡体字
      return /hant|-tw|-hk|-mo/.test(tag) ? "zh-Hant" : "zh-Hans";
    }
    if (base === "pt") return "pt-BR"; // ポルトガル語は、ブラジル版だけ用意している
    if (base === "in") return "id"; // 古いインドネシア語の書き方
    if (SUPPORTED.has(base)) return base as Locale;
  }
  return FALLBACK;
}

function systemLanguages(): readonly string[] {
  if (typeof navigator === "undefined") return [];
  return navigator.languages?.length ? navigator.languages : [navigator.language];
}

function loadPreference(): LanguagePreference {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === "system" || (saved !== null && SUPPORTED.has(saved))) return saved as LanguagePreference;
  } catch {
    // 読めない環境では、システムの言語にする
  }
  return "system";
}

let preference: LanguagePreference = loadPreference();
let locale: Locale = preference === "system" ? resolveLocale(systemLanguages()) : preference;
let version = 0; // 言語の設定が変わるたびに増やす（画面の描き直しのきっかけ）
const listeners = new Set<() => void>();

function apply() {
  locale = preference === "system" ? resolveLocale(systemLanguages()) : preference;
  if (typeof document !== "undefined") document.documentElement.lang = locale;
  version += 1;
  for (const listener of listeners) listener();
}

/** 言語の設定を変えて、端末に覚える */
export function setLanguagePreference(next: LanguagePreference) {
  preference = next;
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // 保存できない環境でも、開いている間は使う
  }
  apply();
}

// 起動時と、OS の言語が変わったとき（システムの言語を選んでいる場合）に合わせる
if (typeof document !== "undefined") document.documentElement.lang = locale;
if (typeof window !== "undefined") {
  window.addEventListener("languagechange", () => {
    if (preference === "system") apply();
  });
}

export function currentLocale(): Locale {
  return locale;
}

export function languagePreference(): LanguagePreference {
  return preference;
}

export type Vars = Record<string, string | number>;

const pluralRules = new Map<Locale, Intl.PluralRules>();
const numberFormats = new Map<Locale, Intl.NumberFormat>();

/** 訳の表の 1 項目を、言語と値から文にする（テストしやすいよう、言語を引数で受ける） */
export function format(message: Message, target: Locale, vars?: Vars): string {
  let text: string;
  if (typeof message === "string") {
    text = message;
  } else {
    // 数で言い方が変わる項目（1 song / 2 songs、ロシア語の 3 通りなど）
    let rules = pluralRules.get(target);
    if (!rules) pluralRules.set(target, (rules = new Intl.PluralRules(target)));
    const count = Number(vars?.count ?? 0);
    text = message[rules.select(count) as keyof typeof message] ?? message.other;
  }
  if (!vars) return text;
  let numbers = numberFormats.get(target);
  if (!numbers) numberFormats.set(target, (numbers = new Intl.NumberFormat(target)));
  const nf = numbers;
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const value = vars[name];
    if (value === undefined) return whole;
    return typeof value === "number" ? nf.format(value) : value;
  });
}

const dateFormats = new Map<string, Intl.DateTimeFormat>();
/** 今の言語の日付・時刻の整形（同じ言語・同じ書き方は使い回す） */
export function dateFormat(options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${locale}${JSON.stringify(options)}`;
  let format = dateFormats.get(key);
  if (!format) dateFormats.set(key, (format = new Intl.DateTimeFormat(locale, options)));
  return format;
}

const collators = new Map<string, Intl.Collator>();
/** 今の言語の読み順で文字を比べる（数字は数として比べる：「曲2」は「曲10」より前） */
export function compareText(a: string, b: string): number {
  let collator = collators.get(locale);
  if (!collator) collators.set(locale, (collator = new Intl.Collator(locale, { numeric: true, sensitivity: "base" })));
  return collator.compare(a, b);
}

/** すべての言語での、そのキーの文（タグの無い項目の目印が、言語を変える前のものでも見分けるため） */
export function inEveryLanguage(key: MessageKey): string[] {
  return [...new Set(LANGUAGES.map(({ code }) => format(MESSAGES[code][key] ?? MESSAGES.ja[key], code, {})))];
}

/** 今の言語で、キーの文を返す。{name} は vars の値で置き換える（数は、その言語の数の書き方にする） */
export function t(key: MessageKey, vars?: Vars): string {
  return format(MESSAGES[locale][key] ?? MESSAGES.ja[key], locale, vars);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** 画面の部品で使う。言語が変わると、この部品を描き直す */
export function useI18n() {
  useSyncExternalStore(subscribe, () => version);
  return { t, locale, preference };
}
