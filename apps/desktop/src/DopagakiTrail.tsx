// ドパガキモードのマウスの軌跡：カーソルの通ったあとに、キラキラのグリッターをこぼす。
// 粒は大きさ・形・色がばらばらで、瞬きながら少し舞って落ち、消える。線は引かない。
// 画面の一番手前に描くが、クリックは下の部品に通す。粒が消えきったら描くのをやめる。ドラッグ中（dragover）も出す。
import { useEffect, useRef } from "react";
import { useDopagaki, useDopagakiActive } from "./Dopagaki";
import { dopaLevels } from "./dopagakiSpace";

type Glitter = {
  x: number;
  y: number;
  vx: number; // 1 秒あたりの移動（px）
  vy: number;
  born: number;
  life: number; // 消えるまで（ミリ秒）
  size: number;
  star: boolean; // 十字の星か、丸い粒か
  color: number; // 0〜2 はテーマの色、3 は白い光（ダークだけ）
  twinkle: number; // 瞬きの速さ
  phase: number;
  spin: number;
};
const MAX_GLITTER = 420;
const GRAVITY = 70; // 1 秒あたりの落ちる加速（px）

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
    let glitter: Glitter[] = [];
    let owed = 0; // まだこぼしていない粒の端数
    let last: { x: number; y: number; time: number } | null = null;
    let frame = 0;

    // 4 本の光が伸びる星（真ん中が太く、先がとがる）
    function sparkle(x: number, y: number, size: number, angle: number) {
      g.save();
      g.translate(x, y);
      g.rotate(angle);
      g.beginPath();
      for (let i = 0; i < 4; i += 1) {
        const a = (i * Math.PI) / 2;
        g.lineTo(Math.cos(a) * size * 2.4, Math.sin(a) * size * 2.4);
        g.lineTo(Math.cos(a + Math.PI / 4) * size * 0.45, Math.sin(a + Math.PI / 4) * size * 0.45);
      }
      g.closePath();
      g.fill();
      g.restore();
    }

    function draw() {
      frame = 0;
      const time = performance.now();
      const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
      const width = window.innerWidth;
      const height = window.innerHeight;
      if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);
      }
      g.setTransform(ratio, 0, 0, ratio, 0, 0);
      g.clearRect(0, 0, width, height);
      glitter = glitter.filter((bit) => time - bit.born < bit.life);
      const dark = document.documentElement.dataset.tone === "dark";
      const style = getComputedStyle(canvas);
      const colors = ["--brand-pink", "--brand-purple", "--accent", dark ? "--text" : "--brand-pink"].map((name) => style.getPropertyValue(name).trim());
      g.globalCompositeOperation = dark ? "lighter" : "source-over";
      for (const bit of glitter) {
        const age = (time - bit.born) / bit.life;
        const seconds = (time - bit.born) / 1000;
        const x = bit.x + bit.vx * seconds;
        const y = bit.y + bit.vy * seconds + GRAVITY * seconds * seconds;
        const shine = 0.3 + 0.7 * Math.abs(Math.sin(bit.phase + seconds * bit.twinkle)); // 瞬き
        const fade = age < 0.12 ? age / 0.12 : 1 - (age - 0.12) / 0.88;
        const size = bit.size * (1 - age * 0.4);
        g.fillStyle = colors[bit.color];
        if (dark && bit.size > 2) { // 大きい粒だけ、ふんわり光をまとう
          const halo = g.createRadialGradient(x, y, 0, x, y, size * 3.2);
          halo.addColorStop(0, colors[bit.color]);
          halo.addColorStop(1, "transparent");
          g.globalAlpha = fade * shine * 0.35;
          g.fillStyle = halo;
          g.fillRect(x - size * 3.2, y - size * 3.2, size * 6.4, size * 6.4);
          g.fillStyle = colors[bit.color];
        }
        g.globalAlpha = fade * shine;
        if (bit.star) sparkle(x, y, size, bit.spin * seconds);
        else {
          g.beginPath();
          g.arc(x, y, size * 0.75, 0, Math.PI * 2);
          g.fill();
        }
      }
      if (glitter.length) frame = window.requestAnimationFrame(draw);
    }

    function move(event: MouseEvent) {
      if (document.hidden || !document.hasFocus()) return;
      const time = performance.now();
      const level = dopaLevels(strength.current);
      const x = event.clientX;
      const y = event.clientY;
      const distance = last ? Math.hypot(x - last.x, y - last.y) : 0;
      const elapsed = last ? Math.max(8, time - last.time) / 1000 : 1;
      // カーソルの勢いを、粒に少しだけ受け継がせる
      const pushX = last ? Math.max(-400, Math.min(400, (x - last.x) / elapsed)) * 0.12 : 0;
      const pushY = last ? Math.max(-400, Math.min(400, (y - last.y) / elapsed)) * 0.12 : 0;
      owed += Math.min(80, distance) * level.glitterRate;
      let index = 0;
      const count = Math.floor(owed);
      while (owed >= 1) {
        owed -= 1;
        // 前の位置から今の位置までの間に、まんべんなく置く（速く動かしても途切れない）
        const along = count > 0 ? (index + Math.random()) / count : 1;
        index += 1;
        const angle = Math.random() * Math.PI * 2;
        const scatter = 14 + Math.random() * 46; // 外へ散る速さ
        const offset = Math.random() * Math.PI * 2; // 生まれる場所を、カーソルのまわりに広げる（太い帯になる）
        const away = level.glitterSpread * Math.sqrt(Math.random());
        glitter.push({
          x: (last ? last.x + (x - last.x) * along : x) + Math.cos(offset) * away,
          y: (last ? last.y + (y - last.y) * along : y) + Math.sin(offset) * away,
          vx: Math.cos(angle) * scatter + pushX,
          vy: Math.sin(angle) * scatter + pushY - 12,
          born: time,
          life: level.glitterLife * (0.55 + Math.random() * 0.75),
          size: level.glitterSize * (0.45 + Math.random() ** 2 * 1.1),
          star: Math.random() < 0.38,
          color: Math.floor(Math.random() * 4),
          twinkle: 9 + Math.random() * 16,
          phase: Math.random() * Math.PI,
          spin: (Math.random() - 0.5) * 3,
        });
        if (glitter.length > MAX_GLITTER) glitter.shift();
      }
      last = { x, y, time };
      if (!frame && glitter.length) frame = window.requestAnimationFrame(draw);
    }
    function clear() {
      glitter = [];
      last = null;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, canvas.width, canvas.height);
    }
    // 窓の外へ出たら、次に戻った場所までの間に粒を置かない
    const leave = () => {
      last = null;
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
