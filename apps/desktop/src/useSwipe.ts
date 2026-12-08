// トラックパッドの 2 本指の横スワイプ（プレーヤーでは指の横スワイプも）を、1 回の操作として受け取る（OS の「戻る」と同じ感覚）。
//   ・プレーヤーは指を離した時点、ページ移動は横に一定の量だけ動いた時点で実行する
//   ・横にスクロールできる場所（ホームの横に流れる列など）の上では、その場所のスクロールを優先する
//   ・縦のスクロールの途中では、実行しない
//   ・横の動きは既定の動き（画面全体がゴムのように伸びる）に渡さない
// 進み具合（0〜1）を返すので、画面上のフィードバックを指の動きに合わせられる。
import { useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { clampPlayerSwipe, playerSwipeAtRelease, playerSwipeAxis, swipeDirection, PLAYER_SWIPE_TRIGGER_PX, SWIPE_TRIGGER_PX, type SwipeDir, type SwipeProgress } from "./swipe";

const IDLE_MS = 180; // この間 wheel が来なければ、ひとつのスワイプ（慣性の動きを含む）が終わったとみなす
const MAC_TRACKPAD_EVENT = "mujica-mac-trackpad";
type TrackpadInput = { phase: "begin" | "move" | "end" | "cancel"; x: number; y: number; dx: number; dy: number };

// 横にスクロールできる場所や、手前の再生キューでは、その操作を優先する。
function keepsWheelInput(target: EventTarget | null, root: HTMLElement): boolean {
  for (let el = target instanceof Element ? target : null; el && el !== root; el = el.parentElement) {
    if (el.hasAttribute("data-swipe-ignore")) return true;
    const overflow = getComputedStyle(el).overflowX;
    if ((overflow === "auto" || overflow === "scroll") && el.scrollWidth > el.clientWidth + 1) return true;
  }
  return false;
}

type Options = {
  enabled: boolean;
  player?: boolean; // 曲送りは離した時点で確定し、方向が決まるまで斜め入力を待つ
  canSwipe: (dir: SwipeDir) => boolean; // その向きに実行できるか（戻る先が無い、など）
  onSwipe: (dir: SwipeDir, before: SwipeProgress | null) => void;
};

export function useSwipe(ref: RefObject<HTMLElement | null>, options: Options) {
  const [progress, setProgress] = useState<SwipeProgress | null>(null);
  const { enabled, player } = options;
  const latest = useRef(options);
  latest.current = options;

  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) {
      setProgress(null);
      return;
    }
    const nativeTrackpad = player && isTauri() && /Mac/i.test(navigator.platform);
    const triggerPx = player ? PLAYER_SWIPE_TRIGGER_PX : SWIPE_TRIGGER_PX;
    // ひとつのスワイプの間の状態
    let active = false;
    let blocked = false; // このスワイプでは実行しない（横スクロールの場所・縦のスクロール）
    let fired = false; // このスワイプで、もう実行した
    let dx = 0;
    let dy = 0;
    let horizontal = false;
    let armedDirection: SwipeDir | null = null;
    let before: SwipeProgress | null = null;
    let timer = 0;
    let hintTimer = 0;

    const reset = () => {
      active = false;
      blocked = false;
      fired = false;
      dx = 0;
      dy = 0;
      horizontal = false;
      armedDirection = null;
      before = null;
      setProgress(null);
    };

    const finishPlayerSwipe = () => {
      const dir = horizontal && !blocked ? playerSwipeAtRelease(dx) : null;
      const lastProgress = before;
      reset();
      if (dir && latest.current.canSwipe(dir)) latest.current.onSwipe(dir, lastProgress);
    };

    const move = (deltaX: number, deltaY: number, target: EventTarget | null, preventDefault?: () => void) => {
      if (!active) {
        active = true;
        blocked = keepsWheelInput(target, el);
      }
      if (blocked) return;
      dx += deltaX;
      dy += deltaY;
      const axis = player && !horizontal ? playerSwipeAxis(dx, dy) : null;
      const vertical = player ? axis === "vertical" : Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 4;
      if (vertical) {
        blocked = true;
        setProgress(null);
        return;
      }
      if (player) {
        horizontal ||= axis === "horizontal";
        if (!horizontal) return;
        dx = clampPlayerSwipe(dx, armedDirection);
      }
      if (deltaX === 0) return;
      preventDefault?.();
      if (fired) return;
      const dir = swipeDirection(dx);
      if (!latest.current.canSwipe(dir)) {
        before = null;
        setProgress(null);
        return;
      }
      const ratio = Math.min(1, Math.abs(dx) / triggerPx);
      if (player && ratio === 1) armedDirection ??= dir;
      setProgress({ dir, ratio });
      if (!player && ratio >= 1) {
        fired = true;
        latest.current.onSwipe(dir, before);
        // 実行したときのフィードバックは、少しだけ見せてから消す
        hintTimer = window.setTimeout(() => setProgress(null), 160);
      } else {
        before = { dir, ratio };
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) return; // ピンチ（タイルの大きさ）は別の操作
      if (nativeTrackpad && e.isTrusted) {
        // macOSではネイティブ入力で数える。WebView側は横方向の既定動作だけを止める。
        if (Math.abs(e.deltaX) > Math.abs(e.deltaY) && !keepsWheelInput(e.target, el)) e.preventDefault();
        return;
      }
      if (player && (e as WheelEvent & { momentum?: boolean }).momentum) {
        window.clearTimeout(timer);
        finishPlayerSwipe();
        return;
      }
      window.clearTimeout(timer);
      timer = window.setTimeout(player ? finishPlayerSwipe : reset, IDLE_MS);
      const unit = player ? e.deltaMode : 0;
      move(e.deltaX * (unit === 2 ? el.clientWidth : unit === 1 ? 16 : 1),
        e.deltaY * (unit === 2 ? el.clientHeight : unit === 1 ? 16 : 1), e.target, () => e.preventDefault());
    };

    const onTrackpad = (event: Event) => {
      const { phase, x, y, dx, dy } = (event as CustomEvent<TrackpadInput>).detail;
      if (phase === "cancel") {
        reset();
        return;
      }
      if (phase === "begin") {
        reset();
        const target = document.elementFromPoint(x * window.innerWidth, y * window.innerHeight);
        if (el.contains(target)) move(dx, dy, target);
        return;
      }
      if (!active) return;
      move(dx, dy, null);
      if (phase === "end") finishPlayerSwipe();
    };

    // 指（スマホ・タブレット）：プレーヤーの上を横に払うと曲送り。指を離した時点で決める。
    // 向きはトラックパッドにそろえる（指を右へ動かすと、移動量は負＝前の曲）。
    // 縦にはっきり動いたら、スクロールや「下に払って閉じる」に任せる（move が止める）
    let touch: { x: number; y: number } | null = null;
    const onTouchStart = (e: TouchEvent) => {
      reset();
      const target = e.target as Element | null;
      // 再生位置のバー・音量・一覧の並べ替え・メニューの上では、その操作を優先する
      touch = player && e.touches.length === 1 && !target?.closest("input, ol, .menu, [data-swipe-ignore]")
        ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
    };
    const onTouchMove = (e: TouchEvent) => {
      if (!touch || e.touches.length !== 1) return;
      const { clientX, clientY } = e.touches[0];
      const deltaX = touch.x - clientX;
      const deltaY = touch.y - clientY;
      touch = { x: clientX, y: clientY };
      move(deltaX, deltaY, e.target, () => e.preventDefault());
    };
    const onTouchEnd = () => {
      if (!touch) return;
      touch = null;
      finishPlayerSwipe();
    };
    const onTouchCancel = () => {
      touch = null;
      reset();
    };

    el.addEventListener("wheel", onWheel, { passive: false });
    if (player) {
      el.addEventListener("touchstart", onTouchStart, { passive: true });
      el.addEventListener("touchmove", onTouchMove, { passive: false });
      el.addEventListener("touchend", onTouchEnd);
      el.addEventListener("touchcancel", onTouchCancel);
    }
    if (nativeTrackpad) window.addEventListener(MAC_TRACKPAD_EVENT, onTrackpad);
    window.addEventListener("blur", reset);
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
      el.removeEventListener("touchcancel", onTouchCancel);
      window.removeEventListener(MAC_TRACKPAD_EVENT, onTrackpad);
      window.removeEventListener("blur", reset);
      window.clearTimeout(timer);
      window.clearTimeout(hintTimer);
    };
  }, [ref, enabled, player]);

  return enabled ? progress : null;
}
