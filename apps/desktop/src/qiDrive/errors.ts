import { t } from "../i18n";
import { DOWNLOAD_CANCELLED } from "./client";
// Mujica API のエラー文の見分け方。
// Rust 側（src-tauri/src/mujica.rs）は、サーバーに届かなかったときに「Mujica API に接続できません: …」を返す。
const UNREACHABLE = "Mujica API に接続できません";

// サーバーに届かなかった（つながらない）エラーか。応答が返ってきたうえでの失敗（404 など）は含めない。
export function isConnectionError(message: string): boolean {
  return message.includes(UNREACHABLE);
}

// 裏側（Rust）から届く、よく出る日本語のエラー文を、今の言語の文にして返す。
// 知らない文は、そのまま返す（詳細は元の文のまま見える）。「: …」のあとの詳しい内容は残す。
export function describeError(message: string): string {
  if (message.includes(UNREACHABLE)) return message.replace(UNREACHABLE, t("err.unreachable"));
  if (message.includes(DOWNLOAD_CANCELLED)) return message.replace(DOWNLOAD_CANCELLED, t("err.downloadCancelled"));
  return message;
}
