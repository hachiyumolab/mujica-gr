// スワイプの途中で、画面の端に出す丸い矢印（指を動かすほど内側へ出てきて、実行される量に届くと色が付く）。
// 何も起きないまま指を離せば、そのまま消える。
import type { CSSProperties } from "react";
import { BackIcon } from "./icons";
import type { SwipeDir } from "./swipe";

type Props = {
  progress: { dir: SwipeDir; ratio: number } | null;
  label: Record<SwipeDir, string>; // 読み上げ用（「戻る」「次の曲」など）
  compact?: boolean; // プレーヤーの中に出すときは小さく
};

export function SwipeHint({ progress, label, compact = false }: Props) {
  if (!progress) return null;
  const { dir, ratio } = progress;
  return (
    <div
      className={[
        "swipe-hint",
        // 指を右へ＝左端から出る（戻る・前の曲）、指を左へ＝右端から出る（進む・次の曲）
        dir === "right" ? "from-left" : "from-right",
        ratio >= 1 && "ready",
        compact && "compact",
      ]
        .filter(Boolean)
        .join(" ")}
      style={{ "--swipe": ratio } as CSSProperties}
      role="img"
      aria-label={label[dir]}
    >
      <BackIcon className={dir === "right" ? "" : "flip"} />
    </div>
  );
}
