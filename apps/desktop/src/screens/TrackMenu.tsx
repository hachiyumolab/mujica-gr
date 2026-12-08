// 曲の行の「…」メニュー（右クリックでも開く）。
// 曲ごとの操作（プレイリストに追加・タグの読み直し・ライブラリから外す など）は、ここにまとめる。
// 画面に常にボタンを並べると、どの曲に効くのか分かりにくく、押せないボタンばかりになるため。
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { CheckIcon } from "../icons";
import { OverlayScrollbar } from "../OverlayScrollbar";
import { TOUCH } from "./useLongPress";

export type MenuEntry =
  | { kind: "item"; label: string; onSelect: () => void; danger?: boolean; disabled?: boolean; keepOpen?: boolean; checked?: boolean }
  | { kind: "heading"; label: string }
  | { kind: "divider" };

type Props = {
  x: number; // 開く位置（画面の座標）
  y: number;
  above?: boolean; // 真なら、y を下端にして上向きに開く（画面の下のほうにあるボタンから開くとき）
  // 画面に見えているボタンから開くメニューか。スマホでも下のシートにせず、ボタンのすぐそばに開く
  // （押した場所から目を動かさずに選べるように）。長押しのメニューは、指で隠れないよう下のシートのまま
  anchor?: boolean;
  entries: MenuEntry[];
  onClose: () => void;
};

const EDGE = 8; // 画面の端から離す距離

export function TrackMenu({ x, y, above = false, anchor = false, entries, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });
  // スマホでは、指の位置ではなく、画面の下から出すシートにする（指でメニューが隠れないように）
  const sheet = !anchor && TOUCH && window.matchMedia("(max-width: 640px)").matches;
  const scrimRef = useRef<HTMLDivElement>(null);

  // 画面からはみ出す場合は、内側に寄せる（下にはみ出すなら、上に向けて開く）
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const left = Math.min(x, window.innerWidth - r.width - EDGE);
    const top = above || y + r.height > window.innerHeight - EDGE ? Math.max(EDGE, y - r.height) : y;
    setPos({ left: Math.max(EDGE, left), top });
  }, [x, y, above]);

  // 外側をクリック・Esc・スクロール・ウィンドウの大きさ変更で閉じる
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      // 背景の薄い膜は、指を離したとき（click）に閉じる。下の画面に操作が抜けないように
      if (!ref.current?.contains(e.target as Node) && e.target !== scrimRef.current) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault(); // この Esc は使った（ほかの「Esc で閉じる・外す」に重ねて効かせない）
      onClose();
    };
    const onScroll = (e: Event) => {
      // プレイリストが多いときは、メニューの中を最後までスクロールできるようにする。
      if (e.target !== ref.current) onClose();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", onClose);
    document.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onClose);
      document.removeEventListener("scroll", onScroll, true);
    };
  }, [onClose]);

  // 開いたら最初の項目にフォーカスを移す（キーボードでも操作できるように）
  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, []);

  // ↑↓ で項目を移る
  function onKeyDown(e: ReactKeyboardEvent) {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const items = [...(ref.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = e.key === "ArrowDown" ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
    items[next]?.focus();
  }

  const menu = (
    <div
      ref={ref}
      className={sheet ? "menu sheet" : TOUCH ? "menu touch" : "menu"}
      role="menu"
      style={sheet ? undefined : { left: pos.left, top: pos.top }}
      onKeyDown={onKeyDown}
      onContextMenu={(e) => e.preventDefault()}
    >
      {entries.map((entry, i) => {
        if (entry.kind === "divider") return <div key={i} className="menu-div" role="separator" />;
        if (entry.kind === "heading")
          return (
            <div key={i} className="menu-head">
              {entry.label}
            </div>
          );
        return (
          <button
            key={i}
            type="button"
            role={entry.checked === undefined ? "menuitem" : "menuitemradio"}
            aria-checked={entry.checked}
            className={entry.danger ? "menu-item danger" : "menu-item"}
            disabled={entry.disabled}
            onClick={() => {
              entry.onSelect();
              if (!entry.keepOpen) onClose();
            }}
          >
            {/* 選べる並び順などは、今の選択に ✓ を付ける（✓ の分の幅は、付かない行にもとっておいて文字の頭をそろえる） */}
            {entry.checked !== undefined && <CheckIcon className={entry.checked ? "menu-check" : "menu-check off"} />}
            {entry.label}
          </button>
        );
      })}
      <OverlayScrollbar />
    </div>
  );
  // 開いた場所（一覧の見出しなど）の重なりの中に置くと、後ろの一覧の行がメニューより手前に描かれることがある。
  // いつもページのいちばん外（body）に描いて、ほかのすべての上に出す
  if (!sheet) return createPortal(menu, document.body);
  return createPortal(
    <>
      <div ref={scrimRef} className="menu-scrim" aria-hidden="true" onClick={(e) => { e.stopPropagation(); onClose(); }} />
      {menu}
    </>,
    document.body,
  );
}
