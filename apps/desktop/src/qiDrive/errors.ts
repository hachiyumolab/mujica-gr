// Mujica API のエラー文の見分け方。
// Rust 側（src-tauri/src/mujica.rs）は、サーバーに届かなかったときに「Mujica API に接続できません: …」を返す。
const UNREACHABLE = "Mujica API に接続できません";

// サーバーに届かなかった（つながらない）エラーか。応答が返ってきたうえでの失敗（404 など）は含めない。
export function isConnectionError(message: string): boolean {
  return message.includes(UNREACHABLE);
}
