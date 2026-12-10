// 取り消せない操作（プレイリストの削除・ライブラリから外す など）の前に出す確認の小さな窓。
// macOS の確認と同じ形：問いかけの見出し、何が起きるかの説明、［キャンセル］と［実行（赤）］。
//   ・はじめは［キャンセル］を選んでおく（Enter を勢いで押しても消えないように）
//   ・Esc・窓の外を押すとキャンセル
// 「今後は表示しない」は付けない。取り消せない操作の確認は、慣れて読まずに押すようになったころに事故が起きるため。
import { useEffect, useRef } from "react";
import { t } from "../i18n";
import { OverlayScrollbar } from "../OverlayScrollbar";

type Props = {
  title: string; // 問いかけ（例：「『お気に入り』を削除しますか？」）
  message: string; // 何が起きるか・何が残るか
  confirmLabel: string; // 実行のボタンの文字（例：「削除」）
  cancelLabel?: string; // 取りやめのボタンの文字（指定しなければ「キャンセル」）。実行が「やめる」のときなど、紛らわしい場面で使う
  tone?: "danger" | "primary"; // 実行のボタンの色（消す操作は赤、入れ直しなど消さない操作は青）
  onConfirm: () => void;
  onCancel: () => void;
};

export function ConfirmDialog({ title, message, confirmLabel, cancelLabel, tone = "danger", onConfirm, onCancel }: Props) {
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    cancelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault(); // 選択の解除など、ほかの Esc の処理に渡さない
      onCancel();
    };
    // 再生画面が window で Esc を受け取る前に、まず確認画面を閉じる。
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onCancel]);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div className="modal confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-message">
        <h2 id="confirm-title" className="modal-title">
          {title}
        </h2>
        <p id="confirm-message" className="confirm-message">
          {message}
        </p>
        <div className="modal-actions">
          <button ref={cancelRef} type="button" className="btn" onClick={onCancel}>
            {cancelLabel ?? t("common.cancel")}
          </button>
          <button type="button" className={tone === "danger" ? "btn danger" : "btn primary"} onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
        <OverlayScrollbar />
      </div>
    </div>
  );
}
