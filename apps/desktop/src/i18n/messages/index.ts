// 言語ごとの訳の表をまとめる。日本語（ja）が元で、キーの一覧も ja から決まる
import type { Locale } from "../index";
import { ja } from "./ja";
import { en } from "./en";
import { zhHans } from "./zh-Hans";
import { zhHant } from "./zh-Hant";
import { ko } from "./ko";
import { de } from "./de";
import { fr } from "./fr";
import { it } from "./it";
import { es } from "./es";
import { ptBR } from "./pt-BR";
import { ru } from "./ru";
import { id } from "./id";
import { th } from "./th";
import { vi } from "./vi";
export type { Message, MessageKey, Messages } from "./types";
import type { Messages } from "./types";

export const MESSAGES: Record<Locale, Messages> = {
  ja, en, "zh-Hans": zhHans, "zh-Hant": zhHant, ko, de, fr, it, es, "pt-BR": ptBR, ru, id, th, vi,
};
