// 再生位置のバーの操作。動かしている間はつまみの位置だけを変え、指を離したときに初めて飛ぶ（ドラッグ中に何度も読み直さない）。
import { useRef, useState } from "react";
import type { ChangeEvent, PointerEvent } from "react";
import { seekPositionAt } from "./seekPosition";

export function useSeekDrag(seek: (seconds: number) => void) {
  const [dragAt, setDragAt] = useState<number | null>(null);
  // 指の操作では、画面の描き直しより先に「離した」が届くことがあるので、値は描画を待たずに覚える
  const latest = useRef<number | null>(null);

  function commit() {
    const at = latest.current;
    latest.current = null;
    setDragAt(null);
    if (at !== null) seek(at);
  }

  function preview(at: number) {
    latest.current = at;
    setDragAt(at);
  }
  // iPhone は、線をタップしてもつまみが動かないので、指の位置から自分で計算する
  function follow(event: PointerEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const box = input.getBoundingClientRect();
    preview(seekPositionAt(event.clientX, box.left, box.width, Number(input.max)));
  }

  return {
    dragAt,
    props: {
      onChange: (event: ChangeEvent<HTMLInputElement>) => preview(Number(event.target.value)), // キー操作
      onPointerDown: (event: PointerEvent<HTMLInputElement>) => {
        if (event.button !== 0 || event.currentTarget.disabled) return;
        event.preventDefault(); // ブラウザー標準のつまみの操作と、二重に動かさない
        event.currentTarget.focus({ preventScroll: true });
        event.currentTarget.setPointerCapture(event.pointerId); // バーの外へ指が出ても、離すまで追う
        follow(event);
      },
      onPointerMove: (event: PointerEvent<HTMLInputElement>) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) follow(event);
      },
      onPointerUp: commit,
      // 指の操作がブラウザーに打ち切られると pointerup は来ないので、ほかの「終わり」でも確定する
      onPointerCancel: commit,
      onTouchEnd: commit,
      onKeyUp: commit,
      onBlur: commit,
      "data-swipe-ignore": "", // 横に動かしても、曲送りやサイドバーの操作にしない
    },
  };
}
