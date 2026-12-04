// サーバーにつながらないときの案内（ライブラリ・Qi Drive・取り込み状況で共通）。
// 何を確かめればよいかと、やり直しのボタンを出す。技術的なエラー文は、開いたときだけ見せる。
import { WarningIcon } from "../icons";

export function ServerConnectionRequired({ message, onOpenSettings }: { message: string; onOpenSettings: () => void }) {
  return (
    <div className="set-section">
      <h2>サーバーの接続先が未設定です</h2>
      <p className="set-note">{message}</p>
      <div className="set-row">
        <button type="button" className="btn primary" onClick={onOpenSettings}>接続先を設定する</button>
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
      <h2>サーバーにつながりません</h2>
      <p>
        接続先（{baseUrl}）に届きませんでした。サーバーの Mujica が動いているか、この端末の Tailscale
        がつながっているかを確かめてください。
      </p>
      <div className="empty-actions">
        <button type="button" className="btn primary" disabled={busy} onClick={onRetry}>
          {busy ? "読み込み中…" : "もう一度読み込む"}
        </button>
        <button type="button" className="btn" onClick={onOpenSettings}>
          接続先を確認する
        </button>
      </div>
      <details className="empty-detail">
        <summary>くわしいエラー</summary>
        <code>{error}</code>
      </details>
    </div>
  );
}
