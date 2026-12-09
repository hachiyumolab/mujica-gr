// サーバーのバックアップの暗号化に使う、画面側の小さな部品。暗号そのものはサーバーが行う（パスフレーズは、通信のヘッダーで渡す）。

/** 暗号化されたバックアップの形式名（サーバーと同じ） */
export const ENCRYPTED_FORMAT = "mujica-server-encrypted";
/** パスフレーズの最短の文字数（サーバーと同じ） */
export const MIN_PASSPHRASE_CHARS = 8;

/** ヘッダーに載せる形にする。パスフレーズ（UTF-8）を base64 にする。日本語のパスフレーズも通る */
export function encodePassphrase(passphrase: string): string {
  let binary = "";
  for (const byte of new TextEncoder().encode(passphrase)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** ファイルの本文が、暗号化されたバックアップか */
export function isEncryptedBackup(text: string): boolean {
  try {
    const data: unknown = JSON.parse(text);
    return !!data && typeof data === "object" && (data as { format?: unknown }).format === ENCRYPTED_FORMAT;
  } catch {
    return false;
  }
}

/** 書き出し用のパスフレーズの検査。問題がなければ null、あれば、画面に出す文言のキー */
export function passphraseProblem(passphrase: string, confirm: string): "short" | "mismatch" | null {
  if ([...passphrase].length < MIN_PASSPHRASE_CHARS) return "short";
  return passphrase === confirm ? null : "mismatch";
}
