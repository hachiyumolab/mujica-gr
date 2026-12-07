// 「次に再生」の一覧を、つまみ（≡）のドラッグか ↑↓ キーで並び替える。再生キューと再生画面で共通。
// 指でも動かせるように、ブラウザのドラッグ＆ドロップではなく、ポインターの動きで作る。
// 一覧の行（li）には data-queue-id を付ける。
import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent } from "react";

const EDGE_PX = 40; // 端からこの距離に入ったら、一覧を自動で送る
const SCROLL_PX = 10; // 1 コマで送る量

type Drag = { id: number; target: number | null; after: boolean };

// 一覧を実際にスクロールさせている要素（画面の幅によって、一覧自身か外側の枠かが変わる）
function scrollerOf(element: HTMLElement): HTMLElement | null {
  for (let el: HTMLElement | null = element; el; el = el.parentElement) {
    const overflow = getComputedStyle(el).overflowY;
    if ((overflow === "auto" || overflow === "scroll") && el.scrollHeight > el.clientHeight) return el;
  }
  return null;
}

export function useQueueReorder(move: (id: number, target: number, after: boolean) => void) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const stop = useRef<() => void>(undefined);
  useEffect(() => () => stop.current?.(), []); // ドラッグ中に画面が閉じても、後始末する

  function start(event: PointerEvent<HTMLElement>, id: number) {
    const list = event.currentTarget.closest("ol");
    if (event.button !== 0 || !list) return;
    event.preventDefault();
    event.stopPropagation();
    stop.current?.();
    let y = event.clientY;
    let current: Drag = { id, target: null, after: false };
    let frame = 0;
    setDrag(current);

    const locate = () => {
      const rows = Array.from(list.querySelectorAll<HTMLElement>("li[data-queue-id]"));
      // ポインターより下に真ん中がある最初の行の前へ。どれも上なら、最後の行の後ろへ
      const below = rows.find((row) => {
        const box = row.getBoundingClientRect();
        return y < box.top + box.height / 2;
      });
      const row = below ?? rows[rows.length - 1];
      const next = { id, target: row ? Number(row.dataset.queueId) : null, after: !below };
      if (next.target === current.target && next.after === current.after) return;
      current = next;
      setDrag(next);
    };
    const tick = () => {
      const scroller = scrollerOf(list);
      if (scroller) {
        const box = scroller.getBoundingClientRect();
        const step = y < box.top + EDGE_PX ? -SCROLL_PX : y > box.bottom - EDGE_PX ? SCROLL_PX : 0;
        if (step) {
          scroller.scrollTop += step;
          locate();
        }
      }
      frame = window.requestAnimationFrame(tick);
    };
    const onMove = (e: globalThis.PointerEvent) => {
      y = e.clientY;
      locate();
    };
    const finish = (apply: boolean) => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKey, true);
      stop.current = undefined;
      setDrag(null);
      if (apply && current.target !== null) move(current.id, current.target, current.after);
    };
    const onUp = () => finish(true);
    const onCancel = () => finish(false);
    // Esc は並び替えだけをやめる（キューや再生画面は閉じない）
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      finish(false);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKey, true);
    frame = window.requestAnimationFrame(tick);
    stop.current = () => finish(false);
  }

  function key(event: KeyboardEvent<HTMLElement>, id: number) {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    event.stopPropagation();
    const down = event.key === "ArrowDown";
    const row = event.currentTarget.closest("li");
    const other = down ? row?.nextElementSibling : row?.previousElementSibling;
    if (!(other instanceof HTMLElement) || other.dataset.queueId === undefined) return;
    const handle = event.currentTarget;
    move(id, Number(other.dataset.queueId), down);
    window.requestAnimationFrame(() => handle.focus()); // 行が動いても、同じつまみを選んだままにする
  }

  // 行に付ける目印（動かしている行と、入る場所の線）
  const rowProps = (id: number) => ({
    "data-queue-id": id,
    "data-dragging": drag?.id === id ? "" : undefined,
    "data-drop": drag && drag.id !== id && drag.target === id ? (drag.after ? "after" : "before") : undefined,
  });

  return { start, key, rowProps };
}
