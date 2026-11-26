// 空の状態（まだ何も無い・見つからない）。何をすれば進めるかを、その場所へのボタンと一緒に見せる。
// 行き止まりを作らないため（docs/desktop-ux.md 10 章）。
import type { ReactNode } from "react";

type Props = {
  icon: ReactNode;
  title: string;
  body?: ReactNode;
  actions?: ReactNode;
  tone?: "danger";
};

export function EmptyState({ icon, title, body, actions, tone }: Props) {
  return (
    <div className="empty">
      <div className={tone === "danger" ? "empty-icon danger" : "empty-icon"}>{icon}</div>
      <h2>{title}</h2>
      {body && <p>{body}</p>}
      {actions && <div className="empty-actions">{actions}</div>}
    </div>
  );
}
