// 小さな窓（確認・名前の入力・情報）。
// ・暗幕を押すか Esc で閉じる
// ・開いたら決まった所にフォーカスを置き、Tab は窓の中だけを回る（窓の裏の部品に移らない）
// ・閉じたら、開く前にフォーカスがあった所に戻す（キーボードで操作していた場所を見失わない）
// 取り返しのつかない操作の確認（ConfirmDialog の danger）では、初めのフォーカスを「キャンセル」に置く。
// Enter を押しただけで消えないようにするため（docs/desktop-ux.md の P6）。
import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";

const FOCUSABLE = "button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [href], [tabindex]:not([tabindex='-1'])";

type ModalProps = {
  title: string;
  children: ReactNode;
  actions?: ReactNode; // 下に右寄せで並べるボタン
  onClose: () => void;
  initialFocus?: string; // 開いたときにフォーカスを置く要素（CSS セレクター）。無ければ最初の部品
  wide?: boolean; // 中身が多い窓（移動先の候補など）は広くする
};

export function Modal({ title, children, actions, onClose, initialFocus, wide = false }: ModalProps) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();

  // 開いたときのフォーカスと、閉じたときに戻す場所
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const box = ref.current;
    const target = (initialFocus && box?.querySelector<HTMLElement>(initialFocus)) || box?.querySelector<HTMLElement>(FOCUSABLE);
    target?.focus();
    return () => {
      // 戻す先が画面から消えていたら（メニューの項目など）何もしない
      if (before && document.contains(before)) before.focus();
    };
    // 開いたときに一度だけ
  }, []);

  // Esc で閉じる。Tab は窓の中で回す
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault(); // この Esc は使った（ほかの「Esc で閉じる・外す」に重ねて効かせない）
        onClose();
        return;
      }
      if (e.key !== "Tab" || !ref.current) return;
      const items = [...ref.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} className={wide ? "modal wide" : "modal"} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId} className="modal-title">
          {title}
        </h2>
        <div className="modal-body">{children}</div>
        {actions && <div className="modal-actions">{actions}</div>}
      </div>
    </div>
  );
}

type ConfirmProps = {
  title: string;
  body: ReactNode; // 何が起きて、何が起きないか（例：「Qi Drive のファイルは消えません」）
  confirmLabel: string;
  danger?: boolean; // 取り返しのつかない操作か（赤いボタン・初めのフォーカスはキャンセル）
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
};

export function ConfirmDialog({ title, body, confirmLabel, danger = false, busy = false, onConfirm, onCancel }: ConfirmProps) {
  return (
    <Modal
      title={title}
      onClose={onCancel}
      initialFocus={danger ? "[data-role='cancel']" : "[data-role='confirm']"}
      actions={
        <>
          <button type="button" className="btn" data-role="cancel" onClick={onCancel}>
            キャンセル
          </button>
          <button
            type="button"
            className={danger ? "btn danger-fill" : "btn primary"}
            data-role="confirm"
            disabled={busy}
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </>
      }
    >
      <div className="modal-text">{body}</div>
    </Modal>
  );
}

type PromptProps = {
  title: string;
  label: string; // 入力欄の名前
  initialValue?: string;
  placeholder?: string;
  confirmLabel: string;
  validate?: (value: string) => string | null; // 問題があれば理由を返す（無ければ null）
  busy?: boolean;
  onSubmit: (value: string) => void;
  onCancel: () => void;
};

export function PromptDialog({
  title,
  label,
  initialValue = "",
  placeholder,
  confirmLabel,
  validate,
  busy = false,
  onSubmit,
  onCancel,
}: PromptProps) {
  const [value, setValue] = useState(initialValue);
  const [touched, setTouched] = useState(false); // 一度でも決定を押したか（押す前から「入力してください」を出さない）
  const problem = validate ? validate(value) : null;
  const inputId = useId();

  // 開いたら入力欄の文字を全部選ぶ（名前の変更は、打ち直すことが多いため）
  useEffect(() => {
    const el = document.getElementById(inputId) as HTMLInputElement | null;
    el?.select();
  }, [inputId]);

  function submit() {
    setTouched(true);
    if (problem || busy) return;
    onSubmit(value.trim());
  }

  return (
    <Modal
      title={title}
      onClose={onCancel}
      initialFocus="input"
      actions={
        <>
          <button type="button" className="btn" onClick={onCancel}>
            キャンセル
          </button>
          <button type="submit" form={`${inputId}-form`} className="btn primary" disabled={busy || (touched && problem !== null)}>
            {confirmLabel}
          </button>
        </>
      }
    >
      <form
        id={`${inputId}-form`}
        className="modal-form"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <label className="field-label" htmlFor={inputId}>
          {label}
        </label>
        <input
          id={inputId}
          className="field-input"
          value={value}
          placeholder={placeholder}
          maxLength={200}
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => setValue(e.target.value)}
        />
        {touched && problem && (
          <p className="field-error" role="alert">
            {problem}
          </p>
        )}
      </form>
    </Modal>
  );
}
