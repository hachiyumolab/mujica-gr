// ドパガキの強さをすぐ触れるボタン。「光の音量」なので、プレーヤーの右側、音量の隣に置く（どの画面でも見える）。
// ドパガキモードがオフのときは、ボタンごと出さない。押すとボタンの上に小さな窓が開き、スライダー（限界突破の押し込みも）を触れる。
// 窓はボタンの真ん中にそろえて開き、窓の右端に寄りすぎるときだけ左へずらす。スライダーの右に、限界突破で押し込む余白を残すため。
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { useDopagaki } from "./Dopagaki";
import { DopagakiSlider } from "./DopagakiSlider";
import { MAX_DOPAGAKI_INTENSITY } from "./dopagakiSpace";
import { SparkleIcon } from "./icons";

export function DopagakiQuick({ className }: { className: string }) {
  const preferences = useDopagaki();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const byKey = useRef(false); // キーボードで開いたか
  const [shift, setShift] = useState(0); // 窓を左へずらす量（px）

  // 開いたら、窓が画面の右端から 24px 以上離れるようにずらす（押し込みの余白のため）
  useLayoutEffect(() => {
    if (!open) return;
    const pop = wrap.current?.querySelector<HTMLElement>(".dopa-quick-pop");
    const button = wrap.current?.querySelector("button")?.getBoundingClientRect();
    if (!pop || !button) return;
    const half = pop.offsetWidth / 2;
    const center = button.left + button.width / 2;
    setShift(Math.max(0, center + half - (window.innerWidth - 24)) + Math.min(0, center - half - 12));
  }, [open]);
  const popId = useId();

  // 窓の外を押す・Esc で閉じる（Esc は再生画面を閉じる操作より先に受け、窓だけを閉じる）
  useEffect(() => {
    if (!open) return;
    const down = (event: MouseEvent) => {
      if (!wrap.current?.contains(event.target as Node)) setOpen(false);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setOpen(false);
      wrap.current?.querySelector("button")?.focus();
    };
    document.addEventListener("mousedown", down);
    window.addEventListener("keydown", key, true);
    // キーボードで開いたら、すぐ動かせるようにスライダーへ（マウスのときは、枠が出ないよう移さない）
    if (byKey.current) wrap.current?.querySelector<HTMLInputElement>('input[type="range"]')?.focus();
    return () => {
      document.removeEventListener("mousedown", down);
      window.removeEventListener("keydown", key, true);
    };
  }, [open]);

  // オフにしたら、小窓も閉じた状態に戻す（次にオンにしたとき、開いたまま出てこないように）
  useEffect(() => {
    if (!preferences.enabled) setOpen(false);
  }, [preferences.enabled]);

  if (!preferences.enabled) return null;
  const limit = preferences.intensity > MAX_DOPAGAKI_INTENSITY;
  const label = `D.P.G.K. の強さ（${limit ? "限界突破" : `${preferences.intensity}%`}）`;
  return (
    <div ref={wrap} className="dopa-quick">
      <button type="button" className={[className, "dopa-quick-btn", open && "open", limit && "dopa-limit"].filter(Boolean).join(" ")}
        aria-label={label} title={label} aria-expanded={open} aria-controls={open ? popId : undefined} aria-haspopup="dialog"
        onClick={(event) => {
          byKey.current = event.detail === 0;
          setOpen((v) => !v);
        }}>
        <SparkleIcon />
      </button>
      {open && (
        <div id={popId} className="dopa-quick-pop" role="dialog" aria-label="D.P.G.K. の強さ" style={{ "--shift": `${shift}px` } as CSSProperties}>
          <DopagakiSlider compact />
        </div>
      )}
    </div>
  );
}
