// サーバーにつながらないときの案内（ライブラリ・Qi Drive・取り込み状況で共通）。
// 何を確かめればよいかと、やり直しのボタンを出す。技術的なエラー文は、開いたときだけ見せる。
import { WarningIcon } from "../icons";
import { t } from "../i18n";

export function ServerConnectionRequired({ message, onOpenSettings }: { message: string; onOpenSettings: () => void }) {
  return (
    <div className="set-section">
      <h2>{t("srv.notSet")}</h2>
      <p className="set-note">{message}</p>
      <div className="set-row">
        <button type="button" className="btn primary" onClick={onOpenSettings}>{t("srv.setUp")}</button>
      </div>
    </div>
  );
}

type Props = {
  baseUrl: string;
  error: string;
  busy: boolean; // 読み直し中
  onRetry: () => void;
  onOpenSettings: () => void;
};

export function ServerUnreachable({ baseUrl, error, busy, onRetry, onOpenSettings }: Props) {
  return (
    <div className="empty">
      <div className="empty-icon danger">
        <WarningIcon />
      </div>
      <h2>{t("srv.unreachable")}</h2>
      <p>{t("srv.unreachableBody", { baseUrl })}</p>
      <div className="empty-actions">
        <button type="button" className="btn primary" disabled={busy} onClick={onRetry}>
          {t(busy ? "lib.loading" : "lib.reload")}
        </button>
        <button type="button" className="btn" onClick={onOpenSettings}>
          {t("srv.checkSettings")}
        </button>
      </div>
      <details className="empty-detail">
        <summary>{t("srv.detail")}</summary>
        <code>{error}</code>
      </details>
    </div>
  );
}
