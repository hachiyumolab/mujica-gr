// 訳の表の形。文は 1 つの文字列か、数で言い方が変わるなら Intl.PluralRules の区分ごとの文（other は必ず要る）
import type { ja } from "./ja";

export type Message = string | { zero?: string; one?: string; two?: string; few?: string; many?: string; other: string };
export type MessageKey = keyof typeof ja;
export type Messages = Record<MessageKey, Message>;
