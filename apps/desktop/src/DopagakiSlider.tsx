// ドパガキUIスライダー。35〜100 に加えて、100 で右へさらに押し込むと「限界突破」（値 101）に切り替わる。
// 100 で引っかかり（デテント）、押し込む間はゴムのように抵抗しながら少しだけ伸び（ラバーバンド）、
// しきい値を越えると切り替わる（オーバードラッグ）。届かずに離すと元に戻る。
// キーボードでは、100 で → を押すと限界突破、限界突破中に ← を押すと 100 に戻る。
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { saveDopagaki, useDopagaki } from "./Dopagaki";
import { LIMIT_BREAK_INTENSITY, LIMIT_BREAK_PUSH, MAX_DOPAGAKI_INTENSITY, MIN_DOPAGAKI_INTENSITY, rubberBand } from "./dopagakiSpace";

const UP_KEYS = ["ArrowRight", "ArrowUp", "End", "PageUp"];
const DOWN_KEYS = ["ArrowLeft", "ArrowDown", "Home", "PageDown"];

export function DopagakiSlider() {
  const preferences = useDopagaki();
  const limit = preferences.intensity > MAX_DOPAGAKI_INTENSITY;
  const [stretch, setStretch] = useState(0); // 押し込んで伸びた量（px）
  const [popped, setPopped] = useState(false); // 限界突破した瞬間の弾み
  const latest = useRef(preferences);
  latest.current = preferences;
  const release = useRef<() => void>(() => {}); // 押し込みの見張りをやめる

  useEffect(() => () => release.current(), []);

  function breakLimit() {
    saveDopagaki({ ...latest.current, intensity: LIMIT_BREAK_INTENSITY });
    setPopped(true);
    window.setTimeout(() => setPopped(false), 900);
  }

  // つまみを掴んでいる間、窓のどこへ動かしても追う。100 のまま右端を越えた分が、押し込んだ量
  function down(event: PointerEvent<HTMLInputElement>) {
    release.current();
    const input = event.currentTarget;
    const move = (e: globalThis.PointerEvent) => {
      const over = e.clientX - input.getBoundingClientRect().right;
      if (latest.current.intensity !== MAX_DOPAGAKI_INTENSITY || over <= 0) {
        setStretch(0);
        return;
      }
      if (over >= LIMIT_BREAK_PUSH) {
        stop();
        breakLimit();
        return;
      }
      setStretch(rubberBand(over));
    };
    const stop = () => {
      setStretch(0);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
      release.current = () => {};
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
    release.current = stop;
  }

  function key(event: KeyboardEvent<HTMLInputElement>) {
    if (!limit && preferences.intensity === MAX_DOPAGAKI_INTENSITY && UP_KEYS.includes(event.key)) {
      event.preventDefault();
      breakLimit();
    } else if (limit && DOWN_KEYS.includes(event.key)) {
      event.preventDefault();
      saveDopagaki({ ...preferences, intensity: MAX_DOPAGAKI_INTENSITY });
    }
  }

  const className = ["set-range", "dopa-range", limit && "dopa-limit", popped && "dopa-limit-pop", stretch > 0 && "dopa-pushing"].filter(Boolean).join(" ");
  return (
    <>
      <label className={className} style={{ "--overdrag": `${stretch}px` } as CSSProperties}>
        <span className="set-label">ドパガキUIスライダー</span>
        <input type="range" min={MIN_DOPAGAKI_INTENSITY} max={MAX_DOPAGAKI_INTENSITY} step={5}
          value={Math.min(MAX_DOPAGAKI_INTENSITY, preferences.intensity)}
          aria-valuetext={limit ? "限界突破" : `${preferences.intensity}%`}
          onPointerDown={down}
          onKeyDown={key}
          onChange={(event) => {
            const value = event.currentTarget.valueAsNumber;
            if (limit && value === MAX_DOPAGAKI_INTENSITY) return; // 限界突破中に 100 のまま触っても、解除しない
            saveDopagaki({ ...preferences, intensity: value });
          }} />
        <span className="set-range-value" aria-hidden="true">{limit ? "100+" : `${preferences.intensity}%`}</span>
      </label>
      {(limit || preferences.intensity === MAX_DOPAGAKI_INTENSITY) && (
        <p className="set-note dopa-range-hint" aria-live="polite">
          {limit ? "限界突破中。左へ戻すと解除します。" : "さらに右へ押し込むと、限界突破します。"}
        </p>
      )}
    </>
  );
}
