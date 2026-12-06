// 右端を押し込むと限界突破、左端を押し込むとオフ。届かずに離すと端の値に戻る。
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { t } from "./i18n";
import { saveDopagaki, useDopagaki } from "./Dopagaki";
import { LIMIT_BREAK_INTENSITY, LIMIT_BREAK_PUSH, MAX_DOPAGAKI_INTENSITY, MIN_DOPAGAKI_INTENSITY, rubberBand, intensityFromShown, shownIntensity, MIN_SHOWN, SHOWN_STEP } from "./dopagakiSpace";

const UP_KEYS = ["ArrowRight", "ArrowUp", "End", "PageUp"];
const DOWN_KEYS = ["ArrowLeft", "ArrowDown", "Home", "PageDown"];
const OFF_PUSH = 32; // 左端に留める操作と区別できる押し込み量（px）

// 画面のラベルは「何を調整するか」だけを書き、「スライダー」とは書かない（見ればスライダーと分かるため）。
// 設定ではすぐ上に「D.P.G.K.モード」のスイッチがあるので「強さ」。
// プレーヤーの窓（compact）は、音量のバーと同じく文字のラベルを出さず、読み上げ用の名前だけ付ける
export function DopagakiSlider({ compact = false }: { compact?: boolean }) {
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

  function turnOff() {
    const next = { ...latest.current, enabled: false, intensity: MIN_DOPAGAKI_INTENSITY };
    latest.current = next; // 同じドラッグの入力イベントでオンに戻さない。
    saveDopagaki(next);
  }

  // ドラッグ開始時の両端を基準にする。ラバーバンドで見た目が動いても、しきい値はずらさない。
  // 限界突破しても指を離すまでは見張り続ける（そのまま左へ戻して、また押し込めば、もう一度限界突破する）
  function down(event: PointerEvent<HTMLInputElement>) {
    if (!event.isPrimary || event.button !== 0) return;
    release.current();
    const pointer = event.pointerId;
    const { left, right } = event.currentTarget.getBoundingClientRect();
    let armed = true; // 押し込みで切り替えられる状態か（切り替えたら、右端より内側へ戻すまで切り替えない）
    const move = (e: globalThis.PointerEvent) => {
      if (e.pointerId !== pointer || !latest.current.enabled) return;
      const under = left - e.clientX;
      const over = e.clientX - right;
      if (over <= 0) armed = true;
      if (shownIntensity(latest.current.intensity) === MIN_SHOWN && under > 0) {
        if (under >= OFF_PUSH) {
          stop();
          turnOff();
        } else {
          setStretch(-rubberBand(under));
        }
        return;
      }
      if (latest.current.intensity !== MAX_DOPAGAKI_INTENSITY || over <= 0) {
        setStretch(0);
        return;
      }
      if (over >= LIMIT_BREAK_PUSH) {
        setStretch(0);
        if (armed) {
          armed = false;
          breakLimit();
        }
        return;
      }
      setStretch(rubberBand(over));
    };
    const stop = (e?: globalThis.PointerEvent) => {
      if (e && e.pointerId !== pointer) return;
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
    if (shownIntensity(preferences.intensity) === MIN_SHOWN && (event.key === "ArrowLeft" || event.key === "ArrowDown")) {
      event.preventDefault();
      if (!event.repeat) turnOff();
    } else if (!limit && preferences.intensity === MAX_DOPAGAKI_INTENSITY && UP_KEYS.includes(event.key)) {
      event.preventDefault();
      breakLimit();
    } else if (limit && DOWN_KEYS.includes(event.key)) {
      // 限界突破から下げる：Home はふつうのスライダーと同じく最小へ。ほかのキーは、1 段下の 100 へ戻す
      event.preventDefault();
      saveDopagaki({ ...preferences, intensity: event.key === "Home" ? MIN_DOPAGAKI_INTENSITY : MAX_DOPAGAKI_INTENSITY });
    }
  }

  const className = ["set-range", "dopa-range", compact && "dopa-range-compact", limit && "dopa-limit", popped && "dopa-limit-pop", stretch !== 0 && "dopa-pushing", stretch < 0 && "dopa-pushing-off"].filter(Boolean).join(" ");
  const displayed = shownIntensity(preferences.intensity);
  const position = (displayed - MIN_SHOWN) / (MAX_DOPAGAKI_INTENSITY - MIN_SHOWN) * 100;
  return (
    <>
      <label className={className} style={{ "--overdrag": `${stretch}px`, "--push": String(Math.abs(stretch) / 28) } as CSSProperties}>
        {!compact && <span className="set-label">{t("dopa.strength")}</span>}
        <input type="range" className="set-range-control" min={MIN_SHOWN} max={MAX_DOPAGAKI_INTENSITY} step={SHOWN_STEP}
          aria-label={compact ? t("dopa.strengthLabel") : undefined}
          value={displayed}
          style={{ "--dpgk-range-position": `${position}%` } as CSSProperties}
          aria-valuetext={limit ? t("dopa.limitBreak") : `${displayed}%`}
          onPointerDown={down}
          onKeyDown={key}
          onChange={(event) => {
            if (!latest.current.enabled) return;
            const shown = event.currentTarget.valueAsNumber;
            if (limit && shown === MAX_DOPAGAKI_INTENSITY) return; // 限界突破中に 100 のまま触っても、解除しない
            saveDopagaki({ ...preferences, intensity: intensityFromShown(shown) });
          }} />
        <span className="set-range-value" aria-hidden="true">{limit ? "100+" : `${displayed}%`}</span>
        {/* 押し込んでいる間だけ、つまみの上に小さく出す（ふだんは隠し要素。行の高さは変えない） */}
        <span className="dopa-push-hint" aria-hidden="true">{t(stretch < 0 ? "dopa.pushOff" : "dopa.pushLimit")}</span>
      </label>
    </>
  );
}
