// 再生位置のバーの操作。動かしている間はつまみの位置だけを変え、指を離したときに初めて飛ぶ（ドラッグ中に何度も読み直さない）。
import { useRef, useState } from "react";
import type { ChangeEvent } from "react";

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

  return {
    dragAt,
    props: {
      onChange: (event: ChangeEvent<HTMLInputElement>) => {
        latest.current = Number(event.target.value);
        setDragAt(latest.current);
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
