// 再生画面のジャケットを囲む円形スペクトラム。
// 放射状の線は帯域ごとの強さで伸び縮みし（下が低い音、上が高い音で左右対称）、拍が来るとパルスが輪の上を走って波紋が広がる。
import { useEffect, useRef } from "react";
import { subscribeDopaFrames, silentFrame, type DopaFrame } from "./dopagakiBus";
import { useDopagaki, useDopagakiActive } from "./Dopagaki";

const PULSE_MS = 620; // パルスが下から上まで走る時間
const ART_RATIO = 1.48; // CSS の .dopa-spectrum の大きさ（ジャケットの 1.48 倍）と合わせる

export function DopagakiSpectrum() {
  const active = useDopagakiActive();
  const { intensity } = useDopagaki();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const strength = useRef(intensity / 100);
  strength.current = intensity / 100;

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!active || !canvas || !context) return;
    let pulses: number[] = [];
    const shown = silentFrame(0).bands; // 急に落ちないよう、下がるときはゆっくり

    function draw(frame: DopaFrame) {
      if (!canvas || !context) return;
      const size = canvas.clientWidth;
      if (!size) return;
      const scale = window.devicePixelRatio || 1;
      const pixels = Math.round(size * scale);
      if (canvas.width !== pixels) canvas.width = canvas.height = pixels;
      context.setTransform(scale, 0, 0, scale, 0, 0);
      context.clearRect(0, 0, size, size);

      // 色はデザイントークンから読む（テーマを切り替えると、ここも変わる）
      const style = getComputedStyle(canvas);
      const [low, middle, high] = ["--accent", "--brand-purple", "--brand-pink"].map((name) => style.getPropertyValue(name).trim());
      const gradient = context.createLinearGradient(0, size, 0, 0);
      gradient.addColorStop(0, low);
      gradient.addColorStop(0.5, middle);
      gradient.addColorStop(1, high);

      const power = strength.current;
      const center = size / 2;
      const art = size / ART_RATIO;
      const radius = art * 0.535;
      const reach = art * 0.17 * (0.4 + 0.6 * power);
      context.lineCap = "round";
      context.strokeStyle = gradient;

      context.lineWidth = Math.max(2, art * 0.011);
      context.beginPath();
      const count = shown.length;
      for (let i = 0; i < count; i += 1) {
        shown[i] = Math.max(frame.bands[i], shown[i] * 0.82);
        const length = 2 + reach * shown[i] ** 1.6;
        for (const side of [1, -1]) {
          const angle = Math.PI / 2 + side * ((i + 0.5) / count) * Math.PI; // 下から左右に分かれて上へ
          context.moveTo(center + Math.cos(angle) * radius, center + Math.sin(angle) * radius);
          context.lineTo(center + Math.cos(angle) * (radius + length), center + Math.sin(angle) * (radius + length));
        }
      }
      context.stroke();

      if (frame.beat && pulses.length < 4) pulses.push(frame.time);
      pulses = pulses.filter((start) => frame.time - start < PULSE_MS);
      for (const start of pulses) {
        const progress = (frame.time - start) / PULSE_MS;
        const fade = 1 - progress;
        // 輪の上を走るパルス（左右に 1 本ずつ）
        context.globalAlpha = fade * (0.5 + 0.5 * power);
        context.lineWidth = Math.max(3, art * 0.018);
        for (const side of [1, -1]) {
          const head = Math.PI / 2 + side * progress * Math.PI;
          context.beginPath();
          context.arc(center, center, radius - art * 0.012, Math.min(head, head - side * 0.55), Math.max(head, head - side * 0.55));
          context.stroke();
        }
        // 外へ広がる薄い波紋
        context.globalAlpha = fade * 0.45 * power;
        context.lineWidth = 2;
        context.beginPath();
        context.arc(center, center, Math.min(size / 2 - 2, radius + art * 0.2 * progress), 0, Math.PI * 2);
        context.stroke();
        context.globalAlpha = 1;
      }
    }

    draw(silentFrame(performance.now()));
    const unsubscribe = subscribeDopaFrames(draw);
    // 一時停止中は新しい音が来ないので、大きさが変わったら線の土台を描き直す
    const observer = new ResizeObserver(() => {
      shown.fill(0);
      draw(silentFrame(performance.now()));
    });
    observer.observe(canvas);
    return () => {
      unsubscribe();
      observer.disconnect();
    };
  }, [active]);

  return active ? <canvas ref={canvasRef} className="dopa-spectrum" aria-hidden="true" /> : null;
}
