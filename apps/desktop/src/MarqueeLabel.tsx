// 長い名前だけ、先頭で少し止めてから一定の速さで左へ流す。
import { useLayoutEffect, useRef, useState } from "react";

const SPEED = 34; // px／秒
const PAUSE_MS = 2400;
const GAP = 28; // 末尾と、次に流れてくる先頭の間隔

type Props = {
  text: string;
  className?: string;
  auto?: boolean;
  title?: string;
};

export function MarqueeLabel({ text, className = "lbl", auto = false, title }: Props) {
  const label = useRef<HTMLSpanElement>(null);
  const strip = useRef<HTMLSpanElement>(null);
  const original = useRef<HTMLSpanElement>(null);
  const [distance, setDistance] = useState(0);

  useLayoutEffect(() => {
    const el = label.current;
    const content = original.current;
    const host = el?.closest<HTMLElement>(".nav, td, .lib-album") ?? el?.parentElement;
    if (!el || !content || !host || !strip.current?.animate) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const measure = () => {
      const width = content.offsetWidth;
      setDistance(el.clientWidth > 0 && width > el.clientWidth ? width + GAP : 0);
    };
    let observer: ResizeObserver | undefined;
    let hovered = host.matches(":hover");
    let focused = host.matches(":focus-visible") || !!host.querySelector(":focus-visible");
    const sync = () => {
      if (!motion.matches && (auto || hovered || focused)) {
        measure();
        observer ??= new ResizeObserver(measure);
        observer.observe(el);
      } else {
        observer?.disconnect();
        setDistance(0);
      }
    };
    const enter = () => { hovered = true; sync(); };
    const leave = () => { hovered = false; sync(); };
    const focus = (event: FocusEvent) => {
      focused = event.target instanceof Element && event.target.matches(":focus-visible");
      sync();
    };
    const blur = () => { focused = false; sync(); };
    if (!auto) {
      host.addEventListener("pointerenter", enter);
      host.addEventListener("pointerleave", leave);
      host.addEventListener("focusin", focus);
      host.addEventListener("focusout", blur);
    }
    motion.addEventListener("change", sync);
    sync();
    return () => {
      observer?.disconnect();
      host.removeEventListener("pointerenter", enter);
      host.removeEventListener("pointerleave", leave);
      host.removeEventListener("focusin", focus);
      host.removeEventListener("focusout", blur);
      motion.removeEventListener("change", sync);
    };
  }, [auto, text]);

  useLayoutEffect(() => {
    if (!distance || !strip.current?.animate) return;
    const duration = PAUSE_MS + distance * 1000 / SPEED;
    // 2つ目の先頭が頭出し位置に来たところで周回する。文字列が右に戻る動きは入れない。
    const animation = strip.current.animate([
      { transform: "translateX(0)" },
      { transform: "translateX(0)", offset: PAUSE_MS / duration },
      { transform: `translateX(calc(-100% - ${GAP}px))` },
    ], { duration, iterations: Infinity });
    return () => animation.cancel();
  }, [distance, text]);

  return (
    <span ref={label} className={`${className} marquee${distance ? " on" : ""}`} title={title ?? text}>
      <span ref={strip} className="marquee-strip">
        <span ref={original}>{text}</span>
        {distance > 0 && <span className="marquee-copy" style={{ marginLeft: GAP }} aria-hidden="true">{text}</span>}
      </span>
    </span>
  );
}
