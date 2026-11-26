// その場に開くメニュー（曲の行の「…」・右クリック・プレイリストの右クリックなど）。
// 曲ごとの操作は、ここにまとめる。画面に常にボタンを並べると、どの曲に効くのか分かりにくく、押せないボタンばかりになるため。
// 「プレイリストに追加」のように選択肢が多いものは、横に開く小さなメニュー（サブメニュー）にする。
// 一度に見える選択肢を少なく保つため（docs/desktop-ux.md の P9）。
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, RefObject } from "react";
import { ChevronRightIcon } from "../icons";

export type MenuEntry =
  | { kind: "item"; label: string; onSelect: () => void; danger?: boolean; disabled?: boolean; keepOpen?: boolean }
  | { kind: "submenu"; label: string; entries: MenuEntry[]; disabled?: boolean }
  | { kind: "heading"; label: string }
  | { kind: "divider" };

type Props = {
  x: number; // 開く位置（画面の座標）
  y: number;
  above?: boolean; // 真なら、y を下端にして上向きに開く（画面の下のほうにあるボタンから開くとき）
  entries: MenuEntry[];
  onClose: () => void;
};

const EDGE = 8; // 画面の端から離す距離

// 区切り線の重なりと、先頭・末尾の区切り線を取り除く（項目を条件で出し入れしても、線が 2 本続かないように）
export function tidyEntries(entries: MenuEntry[]): MenuEntry[] {
  const out: MenuEntry[] = [];
  for (const entry of entries) {
    if (entry.kind === "divider" && (out.length === 0 || out[out.length - 1].kind === "divider")) continue;
    out.push(entry);
  }
  while (out.length > 0 && out[out.length - 1].kind === "divider") out.pop();
  return out;
}

// パネルの中で ↑↓ で項目を移る
function moveFocus(panel: HTMLElement | null, dir: 1 | -1) {
  const items = [...(panel?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
  if (items.length === 0) return;
  const i = items.indexOf(document.activeElement as HTMLButtonElement);
  const next = i < 0 ? (dir === 1 ? 0 : items.length - 1) : (i + dir + items.length) % items.length;
  items[next]?.focus();
}

type PanelProps = {
  panelRef: RefObject<HTMLDivElement | null>;
  entries: MenuEntry[];
  style: { left: number; top: number };
  openSub: number | null;
  onOpenSub: (index: number, button: HTMLButtonElement, focus: boolean) => void;
  onCloseSub: () => void;
  onDone: () => void;
  onKeyDown: (e: ReactKeyboardEvent) => void;
};

// メニューの 1 枚（親とサブメニューで共通）
function Panel({ panelRef, entries, style, openSub, onOpenSub, onCloseSub, onDone, onKeyDown }: PanelProps) {
  return (
    <div
      ref={panelRef}
      className="menu"
      role="menu"
      style={style}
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
        if (entry.kind === "submenu")
          return (
            <button
              key={i}
              type="button"
              role="menuitem"
              aria-haspopup="menu"
              aria-expanded={openSub === i}
              className={openSub === i ? "menu-item has-sub open" : "menu-item has-sub"}
              disabled={entry.disabled}
              onMouseEnter={(e) => onOpenSub(i, e.currentTarget, false)}
              onClick={(e) => onOpenSub(i, e.currentTarget, true)}
              onKeyDown={(e) => {
                if (e.key === "ArrowRight" || e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  e.stopPropagation();
                  onOpenSub(i, e.currentTarget, true);
                }
              }}
            >
              <span className="menu-label">{entry.label}</span>
              <ChevronRightIcon className="menu-chevron" />
            </button>
          );
        return (
          <button
            key={i}
            type="button"
            role="menuitem"
            className={entry.danger ? "menu-item danger" : "menu-item"}
            disabled={entry.disabled}
            onMouseEnter={onCloseSub}
            onClick={() => {
              entry.onSelect();
              if (!entry.keepOpen) onDone();
            }}
          >
            <span className="menu-label">{entry.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function TrackMenu({ x, y, above = false, entries: rawEntries, onClose }: Props) {
  const entries = tidyEntries(rawEntries);
  const rootRef = useRef<HTMLDivElement>(null);
  const subRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });
  // 開いているサブメニュー（親の何番目の項目か・開いた項目の位置・開いたらフォーカスを移すか）
  const [sub, setSub] = useState<{ index: number; anchor: DOMRect; focus: boolean } | null>(null);
  const [subPos, setSubPos] = useState({ left: 0, top: 0 });
  const subEntry = sub ? rawEntriesAt(entries, sub.index) : null;

  // 画面からはみ出す場合は、内側に寄せる（下にはみ出すなら、上に向けて開く）
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const left = Math.min(x, window.innerWidth - r.width - EDGE);
    const top = above || y + r.height > window.innerHeight - EDGE ? Math.max(EDGE, y - r.height) : y;
    setPos({ left: Math.max(EDGE, left), top });
  }, [x, y, above]);

  // サブメニューは項目の右に開く。右にはみ出すなら左に、下にはみ出すなら上に寄せる
  useLayoutEffect(() => {
    const el = subRef.current;
    if (!el || !sub) return;
    const r = el.getBoundingClientRect();
    let left = sub.anchor.right - 4;
    if (left + r.width > window.innerWidth - EDGE) left = Math.max(EDGE, sub.anchor.left - r.width + 4);
    const top = Math.max(EDGE, Math.min(sub.anchor.top - 6, window.innerHeight - r.height - EDGE));
    setSubPos({ left, top });
    if (sub.focus) el.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, [sub]);

  // 外側をクリック・Esc・スクロール・ウィンドウの大きさ変更で閉じる
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!rootRef.current?.contains(target) && !subRef.current?.contains(target)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault(); // この Esc は使った（ほかの「Esc で閉じる・外す」に重ねて効かせない）
      onClose();
    };
    // メニューの中のスクロール（項目が多いとき）では閉じない
    const onScroll = (e: Event) => {
      const target = e.target as Node;
      if (rootRef.current?.contains(target) || subRef.current?.contains(target)) return;
      onClose();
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
    rootRef.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, []);

  function openSub(index: number, button: HTMLButtonElement, focus: boolean) {
    setSub((cur) => (cur && cur.index === index && !focus ? cur : { index, anchor: button.getBoundingClientRect(), focus }));
  }

  // サブメニューを閉じて、開いていた親の項目にフォーカスを戻す
  function closeSub(refocus: boolean) {
    if (refocus && sub) rootRef.current?.querySelectorAll<HTMLButtonElement>(".menu-item.has-sub").forEach((b) => {
      if (b.getAttribute("aria-expanded") === "true") b.focus();
    });
    setSub(null);
  }

  return (
    <>
      <Panel
        panelRef={rootRef}
        entries={entries}
        style={pos}
        openSub={sub?.index ?? null}
        onOpenSub={openSub}
        onCloseSub={() => closeSub(false)}
        onDone={onClose}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            moveFocus(rootRef.current, e.key === "ArrowDown" ? 1 : -1);
          }
        }}
      />
      {sub && subEntry && (
        <Panel
          panelRef={subRef}
          entries={tidyEntries(subEntry)}
          style={subPos}
          openSub={null}
          onOpenSub={() => {}}
          onCloseSub={() => {}}
          onDone={onClose}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              moveFocus(subRef.current, e.key === "ArrowDown" ? 1 : -1);
            } else if (e.key === "ArrowLeft") {
              e.preventDefault();
              closeSub(true);
            }
          }}
        />
      )}
    </>
  );
}

// 親の index 番目がサブメニューなら、その中身を返す
function rawEntriesAt(entries: MenuEntry[], index: number): MenuEntry[] | null {
  const entry = entries[index];
  return entry && entry.kind === "submenu" ? entry.entries : null;
}
