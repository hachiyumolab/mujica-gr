// 長い名前だけ、先頭で少し止めてから一定の速さで左へ流す。
//   ・端は、文字をスパッと切らず、フェード（透けて消える）にする。流れ始めたら、左端にもフェードが出る
//   ・はみ出しが小さい（MIN_OVERFLOW 未満）ときは流さない。「…」のまま（全文は title で出る）
//   ・auto（プレーヤーの曲名）は、自動で AUTO_CYCLES 周だけ流して止める。乗せる・フォーカスすると、また流れる
import { useLayoutEffect, useRef, useState } from "react";

const SPEED = 34; // px／秒
const PAUSE_MS = 2400;
const GAP = 28; // 末尾と、次に流れてくる先頭の間隔
const MIN_OVERFLOW = 12; // これ未満のはみ出しは、流さない（数 px のために、名前全体が動くのは大げさ）
const AUTO_CYCLES = 2; // auto のとき、自動で流す周回の数
const FADE = 14; // 端のフェードの幅（px）。index.css の @property --marquee-fade-l と、App.css の .marquee.on を参照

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
  const [hot, setHot] = useState(false); // 乗せている・フォーカスしている

  useLayoutEffect(() => {
    const el = label.current;
    const content = original.current;
    const host = el?.closest<HTMLElement>(".nav, td, .lib-album") ?? el?.parentElement;
    if (!el || !content || !host || !strip.current?.animate) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const measure = () => {
      const width = content.offsetWidth;
      setDistance(el.clientWidth > 0 && width - el.clientWidth >= MIN_OVERFLOW ? width + GAP : 0);
    };
    let observer: ResizeObserver | undefined;
    let hovered = host.matches(":hover");
    let focused = host.matches(":focus-visible") || !!host.querySelector(":focus-visible");
    const sync = () => {
      setHot(hovered || focused);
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
    host.addEventListener("pointerenter", enter);
    host.addEventListener("pointerleave", leave);
    host.addEventListener("focusin", focus);
    host.addEventListener("focusout", blur);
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
    // 乗せている間は止めずに流す。auto は、自動では AUTO_CYCLES 周だけ（常に動き続けると、落ち着かない）
    const iterations = hot ? Infinity : auto ? AUTO_CYCLES : 0;
    if (!iterations) return;
    const duration = PAUSE_MS + distance * 1000 / SPEED;
    const pause = PAUSE_MS / duration;
    const ramp = Math.min(0.06, 300 / duration); // 左端のフェードが出入りする長さ（約 0.3 秒）
    // 2つ目の先頭が頭出し位置に来たところで周回する。文字列が右に戻る動きは入れない。
    const animations = [strip.current.animate([
      { transform: "translateX(0)" },
      { transform: "translateX(0)", offset: pause },
      { transform: `translateX(calc(-100% - ${GAP}px))` },
    ], { duration, iterations })];
    // 止まっているときは左端をくっきり、流れているときは左端も透けて消える。周回の終わりに、また戻す
    if (label.current?.animate) {
      animations.push(label.current.animate([
        { "--marquee-fade-l": "0px" },
        { "--marquee-fade-l": "0px", offset: pause },
        { "--marquee-fade-l": `${FADE}px`, offset: pause + ramp },
        { "--marquee-fade-l": `${FADE}px`, offset: 1 - ramp },
        { "--marquee-fade-l": "0px" },
      ] as Keyframe[], { duration, iterations }));
    }
    return () => animations.forEach((animation) => animation.cancel());
  }, [distance, text, hot, auto]);

  return (
    <span ref={label} className={`${className} marquee${distance ? " on" : ""}`} title={title ?? text}>
      <span ref={strip} className="marquee-strip">
        <span ref={original}>{text}</span>
        {distance > 0 && <span className="marquee-copy" style={{ marginLeft: GAP }} aria-hidden="true">{text}</span>}
      </span>
    </span>
  );
}
