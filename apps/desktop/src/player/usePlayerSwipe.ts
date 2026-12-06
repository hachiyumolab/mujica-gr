import type { RefObject } from "react";
import type { SwipeDir, SwipeProgress } from "../swipe";
import { useSwipe } from "../useSwipe";
import type { usePlayer } from "./PlayerContext";

type SwipePlayer = Pick<ReturnType<typeof usePlayer>,
  "current" | "hasNext" | "hasPreviousTrack" | "next" | "previousTrack">;

// 下部プレーヤーと再生画面で、指を離したときに同じ曲送りをする。
export function usePlayerSwipe(
  ref: RefObject<HTMLElement | null>,
  player: SwipePlayer,
  onCommit?: (dir: SwipeDir, before: SwipeProgress | null) => void,
) {
  return useSwipe(ref, {
    enabled: player.current !== null,
    player: true,
    canSwipe: (dir) => dir === "left" ? player.hasNext : player.hasPreviousTrack,
    onSwipe: (dir, before) => {
      onCommit?.(dir, before);
      if (dir === "left") player.next();
      else player.previousTrack();
    },
  });
}
