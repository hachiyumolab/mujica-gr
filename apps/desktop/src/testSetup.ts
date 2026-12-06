// テストの準備：言語を日本語に固定する（テストが日本語の文言を確かめているため。実行する環境の言語に左右されないように）
import { setLanguagePreference } from "./i18n";

setLanguagePreference("ja");
