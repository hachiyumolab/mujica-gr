import { t } from "../i18n";
// 不具合を報告するときに渡す「診断情報」のテキストを作る。
// 含めるのは、版・環境・接続先の URL・表示の大きさだけ（音声や曲の情報、認証の秘密は含めない）。

export type DiagnosticsInfo = {
  version: string | null; // アプリの版（Tauri の外では分からない）
  platform: string; // 動いている環境（navigator.platform）
  userAgent: string; // ブラウザの情報（navigator.userAgent）
  baseUrl: string; // 保存されている接続先（無ければ空）
  zoom: number; // 表示の大きさ（1 が 100%）
};

// 診断情報を、貼り付けて読める行の並びにする。分からない項目は「不明」「未設定」と書く。
export function diagnosticsText(info: DiagnosticsInfo): string {
  return [
    t("diag.title"),
    t("diag.version", { value: info.version ?? t("diag.unknown") }),
    t("diag.platform", { value: info.platform || t("diag.unknown") }),
    t("diag.userAgent", { value: info.userAgent || t("diag.unknown") }),
    t("diag.baseUrl", { value: info.baseUrl || t("settings.server.unset") }),
    t("diag.zoom", { value: Math.round(info.zoom * 100) }),
  ].join("\n");
}
