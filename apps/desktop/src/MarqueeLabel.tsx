// 長くて切れている名前を、横に流して、最後まで読めるようにする（マーキー）。
//   ・切れていないときは流さない。切れているときも、流していないあいだは「…」で切る
//   ・少し待ってから一定の速さで流し、端で止まって戻る（行ったり来たり）
//   ・OS の「視差効果を減らす」がオンのときは流さない（CSS 側で止める）
// 流し始めるきっかけは 2 とおり：
//   ・ふだん（auto なし）：マウスを乗せたとき・キーボードで選んだときだけ（サイドバーの一覧や表など。全部が一斉に動くとうるさく、
//     表では、目で探して比べるのをじゃまする）。乗せたかどうかは、いちばん近いサイドバーの項目（.nav）か表のセル（td）、
//     どちらも無ければ親で見る。表では、読もうとしているセルだけが流れる
//   ・auto：切れていれば、いつも流す（プレーヤーの曲名など、目で追うのが 1 か所のとき）
import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";

const SPEED = 30; // 流れる速さ（px／秒）。読みながら追える速さ
const MOVE_SHARE = 0.6; // 1 往復の片道のうち、動いている時間の割合（残りは、端で止まって読む時間）

type Props = {
  text: string;
  className?: string;
  auto?: boolean;
  title?: string; // 乗せたときの説明（流さない設定のときも、全体を読めるように）
};

export function MarqueeLabel({ text, className = "lbl", auto = false, title }: Props) {
  const ref = useRef<HTMLSpanElement>(null);
  // 切れているときの、流す長さ（px）。切れていなければ 0
  const [shift, setShift] = useState(0);

  // auto：切れているかを、文字や幅が変わるたびに測る
  useEffect(() => {
    const el = ref.current;
    if (!auto || !el) return;
    const measure = () => setShift(Math.max(0, Math.ceil(el.scrollWidth - el.clientWidth)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [auto, text]);

  useEffect(() => {
    if (auto) return;
    const el = ref.current;
    const host = el?.closest<HTMLElement>(".nav, td") ?? el?.parentElement;
    if (!el || !host) return;
    // 乗せたときに測る（幅は、サイドバーの開閉や名前の変更で変わるので、そのたびに測り直す）
    const measure = () => setShift(Math.max(0, Math.ceil(el.scrollWidth - el.clientWidth)));
    const reset = () => setShift(0);
    host.addEventListener("pointerenter", measure);
    host.addEventListener("focus", measure);
    host.addEventListener("pointerleave", reset);
    host.addEventListener("blur", reset);
    return () => {
      host.removeEventListener("pointerenter", measure);
      host.removeEventListener("focus", measure);
      host.removeEventListener("pointerleave", reset);
      host.removeEventListener("blur", reset);
    };
  }, [auto]);

  const style = shift > 0
    ? ({ "--marquee-shift": `-${shift}px`, "--marquee-dur": `${(shift / SPEED / MOVE_SHARE).toFixed(2)}s` } as CSSProperties)
    : undefined;
  return (
    <span ref={ref} className={[className, "marquee", shift > 0 && "on", auto && "auto"].filter(Boolean).join(" ")} style={style} title={title}>
      <span className="marquee-text">{text}</span>
    </span>
  );
}
