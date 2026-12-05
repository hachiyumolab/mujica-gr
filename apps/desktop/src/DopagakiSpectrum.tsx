// 再生画面のジャケットを囲む円形スペクトラム。
// 放射状の線は帯域ごとの強さで伸び縮みし（下が低い音、上が高い音で左右対称）、拍が来るとパルスが輪の上を走って波紋が広がる。
import { useEffect, useRef } from "react";
import { subscribeDopaFrames, silentFrame, type DopaFrame } from "./dopagakiBus";
import { useDopagaki, useDopagakiActive } from "./Dopagaki";
import { intensityRatio, MAX_DOPAGAKI_INTENSITY } from "./dopagakiSpace";

const PULSE_MS = 620; // パルスが下から上まで走る時間
// 線の本数（片側）。帯域（SPECTRUM_BANDS）より多く引き、あいだの値は隣の帯域からなめらかにつなぐ。
// 細い線をたくさん並べると、太い線を少し並べるより、きめ細かく派手に見える
const SPOKES_PER_SIDE = 90;
// 隣り合う線の長さのギザギザ（0.5〜1.15 倍）。長い線と短い線が交互に混ざるようにして、刺激を強くする。
// 拍が来るたびに組み替える（拍は速くても 1 秒に 2〜3 回なので、1 秒に 3 回を超える明滅をしない守る線に収まる）
const jaggedPattern = (seed: number) =>
  Array.from({ length: SPOKES_PER_SIDE }, (_, j) => {
    const noise = (((Math.sin((j + 1) * 12.9898 + seed * 78.233) * 43758.5453) % 1) + 1) % 1;
    return j % 2 === 0 ? 0.8 + 0.35 * noise : 0.5 + 0.4 * noise; // 偶数番は長め、奇数番は短め
  });

export function DopagakiSpectrum() {
  const active = useDopagakiActive();
  const { intensity } = useDopagaki();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const strength = useRef(intensity);
  strength.current = intensity;
  const redraw = useRef<() => void>(() => {});

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!active || !canvas || !context) return;
    let pulses: number[] = [];
    let jitter = jaggedPattern(0); // いまのギザギザ（拍ごとに組み替える）
    let beats = 0;
    let thump = 0; // 拍の瞬間の跳ね（拍で上がり、すぐ戻る）
    const shown = silentFrame(0).bands; // 画面に出している、その瞬間の強さ（上がるときはすぐ、下がるときは少しゆっくり）
    const usual = silentFrame(0).bands; // 帯域ごとの「いつもの音量」（ゆっくり追いかける平均）
    let lastFrame = silentFrame(performance.now());

    function draw(frame: DopaFrame, sample = true) {
      if (!canvas || !context) return;
      const size = canvas.clientWidth;
      const art = canvas.parentElement?.clientWidth ?? 0;
      if (!size || !art) return;
      const scale = Math.min(window.devicePixelRatio || 1, 2);
      const pixels = Math.round(size * scale);
      if (canvas.width !== pixels) canvas.width = canvas.height = pixels;
      context.setTransform(scale, 0, 0, scale, 0, 0);
      context.clearRect(0, 0, size, size);

      // 色はデザイントークンから読む（テーマを切り替えると、ここも変わる）
      const style = getComputedStyle(canvas);
      const [low, middle, high] = ["--dopa-1", "--dopa-2", "--dopa-3"].map((name) => style.getPropertyValue(name).trim());
      const gradient = context.createLinearGradient(0, size, 0, 0);
      gradient.addColorStop(0, low);
      gradient.addColorStop(0.5, middle);
      gradient.addColorStop(1, high);

      const power = intensityRatio(strength.current);
      const limit = strength.current >= MAX_DOPAGAKI_INTENSITY; // 100 から、以前の限界突破と同じ伸び方
      const center = size / 2;
      const radius = art * 0.53;
      // 描画の縁に光の太さぶん余白を残す。狭い画面でも強さによる差は保つ。
      const room = Math.max(0, center - radius - Math.max(7, art * 0.03));
      // 長さ：余白のうち使う割合。強さ 35 で約 6 割、100 で 9 割、限界突破でいっぱいまで
      const reach = room * (0.6 + 0.3 * power + (limit ? 0.1 : 0));
      context.lineCap = "round";
      context.strokeStyle = gradient;

      context.beginPath();
      const count = shown.length;
      if (sample) {
        for (let i = 0; i < count; i += 1) {
          // 「いつもの音量」を超えた分（その瞬間に急に大きくなった分）を強く出す。同じ音量が続くあいだは短く落ち着かせ、
          // 静かなところと「ズンッ」の差（変化量）をはっきりさせる。いつもの音量のぶんも少しは残す（無音に見えないように）
          const level = frame.bands[i];
          const surge = Math.max(0, level - usual[i] * 0.85);
          usual[i] += (level - usual[i]) * 0.04; // 約 1 秒で追いつく
          shown[i] = Math.max(level * 0.2 + surge * 3.2, shown[i] * 0.6); // 下がるときは、1 回ごとに 4 割ずつ縮む
        }
      }
      if (sample && frame.beat) {
        jitter = jaggedPattern(++beats);
        thump = Math.max(thump, 0.45 + 0.55 * frame.kick); // 弱い拍でも、はっきり跳ねる
      }
      if (sample) thump *= 0.78; // 約 0.2 秒で戻る
      // 感度：音の強さを、強さのスライダーに合わせて増やしてから長さにする（35 で 1.3 倍、100 で 3 倍、限界突破で 3.6 倍）
      const gain = 1.3 + 1.7 * power + (limit ? 0.6 : 0);
      const jump = 1 + thump * (1 + 1.2 * power); // 拍の瞬間に、線全体をぐっと伸ばす（強さ 100 で約 3.2 倍まで）
      for (let j = 0; j < SPOKES_PER_SIDE; j += 1) {
        // この線の位置にあたる帯域の値（隣の 2 つの帯域のあいだを、なめらかにつなぐ）
        const at = ((j + 0.5) / SPOKES_PER_SIDE) * count - 0.5;
        const below = Math.max(0, Math.floor(at));
        const above = Math.min(count - 1, below + 1);
        const t = Math.min(1, Math.max(0, at - below));
        const value = Math.min(1, (shown[below] * (1 - t) + shown[above] * t) * gain);
        // 控えめな音でも線がよく伸びるよう、弱い音ほど持ち上げる（0.5 乗：音の強さ 0.25 で、長さは半分まで伸びる）
        const response = Math.min(1, value) ** 0.5;
        const length = Math.min(room, 2 + reach * (0.035 + 0.965 * response) * jitter[j] * jump);
        for (const side of [1, -1]) {
          const angle = Math.PI / 2 + side * ((j + 0.5) / SPOKES_PER_SIDE) * Math.PI; // 下から左右に分かれて上へ
          context.moveTo(center + Math.cos(angle) * radius, center + Math.sin(angle) * radius);
          context.lineTo(center + Math.cos(angle) * (radius + length), center + Math.sin(angle) * (radius + length));
        }
      }
      // 太さ：細く（360px のジャケットで約 1.2px）。強さを上げても太くせず、長さと光で派手にする
      const weight = Math.max(1, art * 0.0032);
      context.globalAlpha = limit ? 0.3 : 0.12 + power * 0.12;
      context.lineWidth = weight * 3;
      context.stroke();
      context.globalAlpha = 1;
      context.lineWidth = weight;
      context.stroke();

      if (sample && frame.beat && pulses.length < 4) pulses.push(frame.time);
      pulses = pulses.filter((start) => frame.time - start < PULSE_MS);
      for (const start of pulses) {
        const progress = (frame.time - start) / PULSE_MS;
        const fade = 1 - progress;
        // 輪の上を走るパルス（左右に 1 本ずつ）
        context.globalAlpha = fade * (0.56 + 0.44 * power);
        context.lineWidth = Math.max(3, art * 0.018);
        for (const side of [1, -1]) {
          const head = Math.PI / 2 + side * progress * Math.PI;
          context.beginPath();
          context.arc(center, center, radius - art * 0.012, Math.min(head, head - side * 0.55), Math.max(head, head - side * 0.55));
          context.stroke();
        }
        // 外へ広がる薄い波紋
        context.globalAlpha = fade * (0.2 + power * 0.32);
        context.lineWidth = 2;
        context.beginPath();
        context.arc(center, center, radius + reach * progress, 0, Math.PI * 2);
        context.stroke();
        context.globalAlpha = 1;
      }
    }

    const repaint = () => draw({ ...lastFrame, time: performance.now() }, false);
    redraw.current = repaint;
    repaint();
    const unsubscribe = subscribeDopaFrames((frame) => {
      lastFrame = frame;
      draw(frame);
    });
    const observer = new ResizeObserver(repaint);
    observer.observe(canvas);
    return () => {
      unsubscribe();
      observer.disconnect();
      redraw.current = () => {};
    };
  }, [active]);
  useEffect(() => redraw.current(), [intensity]);

  return active ? <canvas ref={canvasRef} className="dopa-spectrum" aria-hidden="true" /> : null;
}
