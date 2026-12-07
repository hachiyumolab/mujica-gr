// OS 標準のスクロールバーを隠し、中身の上に細いつまみを浮かせて描く（Qi Drive の同じ名前の部品を移したもの）。
// 使い方は、スクロールする要素の最後の子として置くだけ。置いた場所の親が対象になる。レイアウトの幅は使わない。
// スクロール中とドラッグ中だけ見せ、触れていないときは、マウスを乗せていても何も出さない。
import { useEffect, useRef, useState } from "react";
import "./OverlayScrollbar.css";

const HIDE_MS = 900; // スクロールが止まってから隠すまで

type Props = {
  axis?: "x" | "y";
  as?: "div" | "li"; // 一覧（ol・ul）の中では li にする
};

export function OverlayScrollbar({ axis = "y", as: Tag = "div" }: Props) {
  const thumbRef = useRef<HTMLElement | null>(null);
  const [active, setActive] = useState(false);

  useEffect(() => {
    const thumb = thumbRef.current;
    const el = thumb?.parentElement;
    if (!thumb || !el) return;
    const vertical = axis === "y";
    let dragging = false;
    let hideTimer: number | undefined;
    let endDrag: (() => void) | undefined;

    el.classList.add("overlay-scroll-host");
    if (getComputedStyle(el).position === "static") el.style.position = "relative";

    const sizes = () => {
      const view = vertical ? el.clientHeight : el.clientWidth;
      const content = vertical ? el.scrollHeight : el.scrollWidth;
      return { view, content, max: Math.max(0, content - view) };
    };
    const position = () => (vertical ? el.scrollTop : el.scrollLeft);
    const scrollToPosition = (value: number) => {
      if (vertical) el.scrollTop = value;
      else el.scrollLeft = value;
    };

    // clamp は中身の増減のときだけ。スクロール中に詰めると、端で弾む動き（macOS・iOS）を打ち消してしまう
    const update = (clamp: boolean) => {
      // 画面の幅によって、スクロールしない指定に戻る要素もある
      const overflow = vertical ? getComputedStyle(el).overflowY : getComputedStyle(el).overflowX;
      const { view, content, max } = sizes();
      if (overflow !== "auto" && overflow !== "scroll") {
        thumb.style.display = "none";
        return;
      }
      // 中身が減って、もう存在しない位置を指していたら、最後の位置まで詰める
      if (clamp && position() > max) scrollToPosition(max);
      if (content <= view + 1) {
        thumb.style.display = "none";
        return;
      }
      thumb.style.display = "";
      const length = Math.max(24, Math.round((view / content) * view));
      const scrolled = Math.min(max, Math.max(0, position()));
      // つまみは中身と一緒に流れるので、スクロールした分を足して、見えている範囲に留める
      const offset = scrolled + (max > 0 ? (scrolled / max) * (view - length) : 0);
      thumb.style[vertical ? "height" : "width"] = `${length}px`;
      thumb.style.transform = vertical ? `translateY(${offset}px)` : `translateX(${offset}px)`;
    };

    const onScroll = () => {
      update(false);
      setActive(true);
      window.clearTimeout(hideTimer);
      hideTimer = window.setTimeout(() => {
        if (!dragging) setActive(false);
      }, HIDE_MS);
    };

    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation(); // 後ろの画面の払う操作などに渡さない
      dragging = true;
      setActive(true);
      thumb.setPointerCapture(event.pointerId);
      const start = vertical ? event.clientY : event.clientX;
      const startScroll = position();
      const { view, max } = sizes();
      const room = view - (vertical ? thumb.offsetHeight : thumb.offsetWidth);
      const move = (e: PointerEvent) => {
        const delta = (vertical ? e.clientY : e.clientX) - start;
        scrollToPosition(Math.min(max, Math.max(0, startScroll + (room > 0 ? (delta / room) * max : 0))));
      };
      endDrag = () => {
        dragging = false;
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", endDrag!);
        window.removeEventListener("pointercancel", endDrag!);
        setActive(false);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", endDrag);
      window.addEventListener("pointercancel", endDrag);
    };
    // つまみを押して離しただけのときに、後ろの画面を閉じるなどの操作が動かないようにする
    const onClick = (event: MouseEvent) => event.stopPropagation();
    const refresh = () => update(true);

    refresh();
    el.addEventListener("scroll", onScroll, { passive: true });
    thumb.addEventListener("pointerdown", onPointerDown);
    thumb.addEventListener("click", onClick);
    window.addEventListener("resize", refresh);

    // 要素自身の大きさと、中身の大きさの両方を見張る（高さが固定の要素は、中身が減っても自身は変わらないため）
    const sizeWatch = new ResizeObserver(refresh);
    const observe = () => {
      sizeWatch.disconnect();
      sizeWatch.observe(el);
      for (const child of el.children) if (child !== thumb) sizeWatch.observe(child);
    };
    observe();
    const contentWatch = new MutationObserver((records) => {
      if (records.some((record) => record.target === el && record.type === "childList")) observe();
      refresh();
    });
    contentWatch.observe(el, { childList: true, subtree: true, characterData: true });

    return () => {
      endDrag?.();
      window.clearTimeout(hideTimer);
      el.removeEventListener("scroll", onScroll);
      thumb.removeEventListener("pointerdown", onPointerDown);
      thumb.removeEventListener("click", onClick);
      window.removeEventListener("resize", refresh);
      sizeWatch.disconnect();
      contentWatch.disconnect();
      el.classList.remove("overlay-scroll-host");
    };
  }, [axis]);

  return (
    <Tag
      ref={(node: HTMLElement | null) => { thumbRef.current = node; }}
      className={`overlay-scrollbar overlay-scrollbar-${axis}`}
      data-state={active ? "active" : "idle"}
      aria-hidden="true"
    />
  );
}
