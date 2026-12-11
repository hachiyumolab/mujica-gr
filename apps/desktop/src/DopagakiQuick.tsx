// D.P.G.K. の強さをすぐ触れるボタン。「光の音量」なので、プレーヤーの右側、音量の隣に置く（どの画面でも見える）。
// D.P.G.K.モードがオフでも、ボタンは出し続ける（ゲージでオフにしたあと、ここからオンに戻せるように）。オフのときは色を薄くする。
// 押すとボタンの上に小さな窓が開き、オンのときはスライダー（限界突破の押し込みも）を、オフのときは「オンにする」ボタンを出す。
// 窓はボタンの真ん中にそろえて開き、窓の右端に寄りすぎるときだけ左へずらす。スライダーの右に、限界突破で押し込む余白を残すため。
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { createPortal } from "react-dom";
import { saveDopagaki, useDopagaki } from "./Dopagaki";
import { DopagakiSlider } from "./DopagakiSlider";
import { MAX_DOPAGAKI_INTENSITY, shownIntensity } from "./dopagakiSpace";
import { SparkleIcon } from "./icons";
import { t } from "./i18n";

export function DopagakiQuick({ className }: { className: string }) {
  const preferences = useDopagaki();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const byKey = useRef(false); // キーボードで開いたか
  const [position, setPosition] = useState({ center: 0, bottom: 0 });

  // プレーヤー内の重なり順から外すので、ボタンの画面上の位置を基準に置く。
  useLayoutEffect(() => {
    if (!open) return;
    const anchor = button.current;
    if (!anchor) return;
    const reposition = () => {
      const bounds = anchor.getBoundingClientRect();
      if (!bounds.width) {
        setOpen(false);
        return;
      }
      setPosition({ center: bounds.left + bounds.width / 2, bottom: window.innerHeight - bounds.top });
    };
    reposition();
    const observer = new ResizeObserver(reposition);
    observer.observe(anchor);
    window.addEventListener("resize", reposition);
    document.addEventListener("fullscreenchange", reposition);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", reposition);
      document.removeEventListener("fullscreenchange", reposition);
    };
  }, [open]);
  const popId = useId();

  // 窓の外を押す・Esc で閉じる（Esc は再生画面を閉じる操作より先に受け、窓だけを閉じる）
  useEffect(() => {
    if (!open) return;
    const down = (event: PointerEvent) => {
      const path = event.composedPath();
      if (button.current && path.includes(button.current)) return;
      if (panel.current && path.includes(panel.current)) return;
      setOpen(false);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener("pointerdown", down, true);
    window.addEventListener("keydown", key, true);
    // キーボードで開いたら、すぐ動かせるようにスライダーへ（マウスのときは、枠が出ないよう移さない）
    if (byKey.current) panel.current?.querySelector<HTMLInputElement>('input[type="range"]')?.focus();
    return () => {
      document.removeEventListener("pointerdown", down, true);
      window.removeEventListener("keydown", key, true);
    };
  }, [open]);

  const { enabled } = preferences;
  const limit = enabled && preferences.intensity > MAX_DOPAGAKI_INTENSITY;
  const label = enabled
    ? t("dopa.strengthValue", { value: limit ? t("dopa.limitBreak") : `${shownIntensity(preferences.intensity)}%` })
    : t("dopa.off");
  return (
    <div className="dopa-quick">
      <button ref={button} type="button" className={[className, "dopa-quick-btn", open && "open", limit && "dopa-limit", !enabled && "off"].filter(Boolean).join(" ")}
        aria-label={label} title={label} aria-expanded={open} aria-controls={open ? popId : undefined} aria-haspopup="dialog"
        onClick={(event) => {
          byKey.current = event.detail === 0;
          setOpen((v) => !v);
        }}>
        <SparkleIcon />
      </button>
      {open && createPortal(
        <div ref={panel} id={popId} className="dopa-quick-pop" role="dialog" aria-label={t(enabled ? "dopa.strengthLabel" : "dopa.mode")}
          style={{ "--anchor-x": `${position.center}px`, "--anchor-bottom": `${position.bottom}px` } as CSSProperties}>
          {enabled ? <DopagakiSlider compact /> : (
            <div className="dopa-quick-off">
              <span>{t("dopa.offNote")}</span>
              <button type="button" className="btn primary" onClick={() => saveDopagaki({ ...preferences, enabled: true })}>{t("dopa.turnOn")}</button>
            </div>
          )}
        </div>,
        button.current?.closest(".app") ?? document.body,
      )}
    </div>
  );
}
