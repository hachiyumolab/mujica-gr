// 接続先（Mujica API の URL）の保存。
// 端末ごとの設定なので localStorage に置く。使えない環境（シークレットウィンドウなど）でも画面は動く。
import { IS_PWA } from "../pwa";

const KEY = "mujica.baseUrl";

// 保存された接続先を返す。なければ空文字。
export function loadBaseUrl(): string {
  if (IS_PWA) return window.location.origin;
  try {
    return window.localStorage.getItem(KEY) ?? "";
  } catch {
    return "";
  }
}

// 接続先を保存する（前後の空白は取り除く）。保存できなくても例外にはしない。
export function saveBaseUrl(value: string): void {
  try {
    window.localStorage.setItem(KEY, value.trim());
  } catch {
    // 保存できない環境では、この回だけ有効な値として扱う
  }
}
