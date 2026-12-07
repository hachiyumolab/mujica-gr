// シャッフル・リピートのボタンが切り替わったときの演出。なった状態ごとに、動きを変える。
// 画面を開いただけでは動かさず、状態が変わったときだけ動かす。
import { useState } from "react";
import type { ReactNode } from "react";
import "./ModeFx.css";

export type ModeState = "shuffle-on" | "shuffle-off" | "repeat-all" | "repeat-one" | "repeat-off";

export function ModeFx({ state, children }: { state: ModeState; children: ReactNode }) {
  const [shown, setShown] = useState({ state, changes: 0 });
  if (shown.state !== state) setShown({ state, changes: shown.changes + 1 });

  return (
    // 切り替わるたびに key を変えて作り直し、動きを最初から流す（続けて押しても毎回動く）
    <span key={shown.changes} className="mode-fx" data-fx={shown.changes > 0 ? shown.state : undefined}>
      {children}
      <span className="mode-fx-bits" aria-hidden="true">
        <i /><i /><i /><i /><i /><i />
      </span>
    </span>
  );
}
