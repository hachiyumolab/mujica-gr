// ドパガキの強さのスライダー（開発中の呼び名は「ドパガキUIスライダー」）。35〜100 に加えて、100 で右へさらに押し込むと「限界突破」（値 101）に切り替わる。
// 100 で引っかかり（デテント）、押し込む間はゴムのように抵抗しながら少しだけ伸び（ラバーバンド）、
// しきい値を越えると切り替わる（オーバードラッグ）。届かずに離すと元に戻る。
// キーボードでは、100 で → を押すと限界突破、限界突破中に ← を押すと 100 に戻る。
// 案内の文字は常には出さない。押し込んでいる間だけ、つまみの上に出す（触った人が手応えで気づく隠し要素にする）。
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { saveDopagaki, useDopagaki } from "./Dopagaki";
import { LIMIT_BREAK_INTENSITY, LIMIT_BREAK_PUSH, MAX_DOPAGAKI_INTENSITY, MIN_DOPAGAKI_INTENSITY, rubberBand, intensityFromShown, shownIntensity, MIN_SHOWN, SHOWN_STEP } from "./dopagakiSpace";

const UP_KEYS = ["ArrowRight", "ArrowUp", "End", "PageUp"];
const DOWN_KEYS = ["ArrowLeft", "ArrowDown", "Home", "PageDown"];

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

  // つまみを掴んでいる間、窓のどこへ動かしても追う。100 のまま右端を越えた分が、押し込んだ量。
  // 限界突破しても指を離すまでは見張り続ける（そのまま左へ戻して、また押し込めば、もう一度限界突破する）
  function down(event: PointerEvent<HTMLInputElement>) {
    release.current();
    const input = event.currentTarget;
    let armed = true; // 押し込みで切り替えられる状態か（切り替えたら、右端より内側へ戻すまで切り替えない）
    const move = (e: globalThis.PointerEvent) => {
      const over = e.clientX - input.getBoundingClientRect().right;
      if (over <= 0) armed = true;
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
      // 限界突破から下げる：Home はふつうのスライダーと同じく最小へ。ほかのキーは、1 段下の 100 へ戻す
      event.preventDefault();
      saveDopagaki({ ...preferences, intensity: event.key === "Home" ? MIN_DOPAGAKI_INTENSITY : MAX_DOPAGAKI_INTENSITY });
    }
  }

  const className = ["set-range", "dopa-range", compact && "dopa-range-compact", limit && "dopa-limit", popped && "dopa-limit-pop", stretch > 0 && "dopa-pushing"].filter(Boolean).join(" ");
  const displayed = shownIntensity(preferences.intensity);
  const position = (displayed - MIN_SHOWN) / (MAX_DOPAGAKI_INTENSITY - MIN_SHOWN) * 100;
  return (
    <>
      <label className={className} style={{ "--overdrag": `${stretch}px`, "--push": String(stretch / 28) } as CSSProperties}>
        {!compact && <span className="set-label">強さ</span>}
        <input type="range" className="set-range-control" min={MIN_SHOWN} max={MAX_DOPAGAKI_INTENSITY} step={SHOWN_STEP}
          aria-label={compact ? "D.P.G.K. の強さ" : undefined}
          value={displayed}
          style={{ "--dpgk-range-position": `${position}%` } as CSSProperties}
          aria-valuetext={limit ? "限界突破" : `${displayed}%`}
          onPointerDown={down}
          onKeyDown={key}
          onChange={(event) => {
            const shown = event.currentTarget.valueAsNumber;
            if (limit && shown === MAX_DOPAGAKI_INTENSITY) return; // 限界突破中に 100 のまま触っても、解除しない
            saveDopagaki({ ...preferences, intensity: intensityFromShown(shown) });
          }} />
        <span className="set-range-value" aria-hidden="true">{limit ? "100+" : `${displayed}%`}</span>
        {/* 押し込んでいる間だけ、つまみの上に小さく出す（ふだんは隠し要素。行の高さは変えない） */}
        <span className="dopa-push-hint" aria-hidden="true">そのまま押し込むと限界突破</span>
      </label>
    </>
  );
}
