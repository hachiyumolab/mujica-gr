// ドパガキUIスライダーをすぐ触れるボタン。見た目の操作なので、上のバーの明るさボタンの隣に置く。
// ドパガキモードの再生画面では上のバーを隠すので、再生画面の右上にも同じものを置く。
// ドパガキモードがオフのときは、ボタンごと出さない。押すと小さな窓が開き、スライダー（限界突破の押し込みも）を触れる。
import { useEffect, useId, useRef, useState } from "react";
import { useDopagaki } from "./Dopagaki";
import { DopagakiSlider } from "./DopagakiSlider";
import { MAX_DOPAGAKI_INTENSITY } from "./dopagakiSpace";
import { SparkleIcon } from "./icons";

export function DopagakiQuick({ className }: { className: string }) {
  const preferences = useDopagaki();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const byKey = useRef(false); // キーボードで開いたか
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

  if (!preferences.enabled) return null;
  const limit = preferences.intensity > MAX_DOPAGAKI_INTENSITY;
  const label = `ドパガキUIスライダー（${limit ? "限界突破" : `${preferences.intensity}%`}）`;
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
        <div id={popId} className="dopa-quick-pop" role="dialog" aria-label="ドパガキUIスライダー">
          <DopagakiSlider />
        </div>
      )}
    </div>
  );
}
