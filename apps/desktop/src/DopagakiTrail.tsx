// ドパガキモードのマウスの軌跡：カーソルの後ろに細くなる光の帯を引き、きらめきをこぼす。
// 画面の一番手前に描くが、クリックは下の部品に通す。光は短く消え、消えきったら描くのをやめる。
// ドラッグ中（dragover）も引く。
import { useEffect, useRef } from "react";
import { useDopagaki, useDopagakiActive } from "./Dopagaki";
import { dopaLevels } from "./dopagakiSpace";

type Point = { x: number; y: number; time: number };
type Spark = Point & { vx: number; vy: number; color: number };
const MAX_POINTS = 90;
const MAX_SPARKS = 120;
const SPARK_MS = 620;

export function DopagakiTrail() {
  const active = useDopagakiActive();
  const { intensity } = useDopagaki();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const strength = useRef(intensity);
  strength.current = intensity;

  useEffect(() => {
    const element = canvasRef.current;
    const context = element?.getContext("2d");
    if (!active || !element || !context) return;
    const canvas = element;
    const g = context;
    let points: Point[] = [];
    let sparks: Spark[] = [];
    let owed = 0; // まだこぼしていないきらめきの端数
    let frame = 0;

    function draw() {
      frame = 0;
      const time = performance.now();
      const level = dopaLevels(strength.current);
      const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
      const width = window.innerWidth;
      const height = window.innerHeight;
      if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);
      }
      g.setTransform(ratio, 0, 0, ratio, 0, 0);
      g.clearRect(0, 0, width, height);
      points = points.filter((point) => time - point.time < level.trailLife);
      sparks = sparks.filter((spark) => time - spark.time < SPARK_MS);
      const style = getComputedStyle(canvas);
      const colors = ["--brand-pink", "--brand-purple", "--accent"].map((name) => style.getPropertyValue(name).trim());
      g.globalCompositeOperation = document.documentElement.dataset.tone === "dark" ? "lighter" : "source-over";
      g.lineCap = "round";
      // 帯：古いところほど細く薄く。色は先端のピンクから、尾の水色へ
      for (let i = 1; i < points.length; i += 1) {
        const from = points[i - 1];
        const to = points[i];
        const fresh = 1 - (time - to.time) / level.trailLife;
        g.strokeStyle = colors[fresh > 0.66 ? 0 : fresh > 0.33 ? 1 : 2];
        for (const [spread, alpha] of [[2.8, 0.13], [1, 0.7]]) { // 外側のにじみと、芯
          g.globalAlpha = alpha * fresh;
          g.lineWidth = Math.max(0.5, level.trailWidth * fresh * spread);
          g.beginPath();
          g.moveTo(from.x, from.y);
          g.lineTo(to.x, to.y);
          g.stroke();
        }
      }
      // きらめき：十字の光が、少し流れながら消える
      g.lineWidth = 1.2;
      for (const spark of sparks) {
        const age = (time - spark.time) / SPARK_MS;
        const x = spark.x + spark.vx * age;
        const y = spark.y + spark.vy * age + 14 * age * age;
        const size = 4.5 * (1 - age);
        g.globalAlpha = (1 - age) * 0.85;
        g.strokeStyle = colors[spark.color];
        g.beginPath();
        g.moveTo(x - size, y);
        g.lineTo(x + size, y);
        g.moveTo(x, y - size);
        g.lineTo(x, y + size);
        g.stroke();
      }
      if (points.length || sparks.length) frame = window.requestAnimationFrame(draw);
    }

    function move(event: MouseEvent) {
      if (document.hidden || !document.hasFocus()) return;
      const time = performance.now();
      const level = dopaLevels(strength.current);
      const before = points[points.length - 1];
      const distance = before ? Math.hypot(event.clientX - before.x, event.clientY - before.y) : 0;
      points.push({ x: event.clientX, y: event.clientY, time });
      if (points.length > MAX_POINTS) points.shift();
      owed += Math.min(60, distance) * level.sparkRate; // 速く動かすほど、多くこぼれる
      while (owed >= 1) {
        owed -= 1;
        const angle = Math.random() * Math.PI * 2;
        const reach = 10 + Math.random() * 28;
        sparks.push({ x: event.clientX, y: event.clientY, time, vx: Math.cos(angle) * reach, vy: Math.sin(angle) * reach, color: Math.floor(Math.random() * 3) });
        if (sparks.length > MAX_SPARKS) sparks.shift();
      }
      if (!frame) frame = window.requestAnimationFrame(draw);
    }
    function clear() {
      points = [];
      sparks = [];
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, canvas.width, canvas.height);
    }
    // 窓の外へ出たら、次に戻った場所と線でつながないようにする
    const leave = () => {
      points = [];
    };
    document.addEventListener("pointermove", move, { passive: true });
    document.addEventListener("dragover", move, { passive: true });
    document.documentElement.addEventListener("pointerleave", leave);
    window.addEventListener("blur", clear);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener("pointermove", move);
      document.removeEventListener("dragover", move);
      document.documentElement.removeEventListener("pointerleave", leave);
      window.removeEventListener("blur", clear);
    };
  }, [active]);

  return active ? <canvas ref={canvasRef} className="dopa-pointer-trail" aria-hidden="true" /> : null;
}
