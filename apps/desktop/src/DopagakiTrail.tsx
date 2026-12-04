// ドパガキモードのグリッター：マウスの軌跡と、プレイリストに入れた・作ったときの「ぶわっ」。
// 軌跡は、カーソルの通ったあとに粒をこぼす。粒は大きさ・形・色がばらばらで、瞬きながら少し舞って落ち、消える。線は引かない。
// プレイリストに入れると、落とした場所から粒が噴き上がり、光の輪が広がり、入った行を粒が走って、行がポンと光る。
// 画面の一番手前に描くが、クリックは下の部品に通す。粒が消えきったら描くのをやめる。ドラッグ中（dragover）も出す。
import { useEffect, useRef } from "react";
import { useDopagaki, useDopagakiActive } from "./Dopagaki";
import { subscribeDopaBursts, type DopaBurst } from "./dopagakiBus";
import { dopaLevels } from "./dopagakiSpace";

type Glitter = {
  x: number;
  y: number;
  vx: number; // 1 秒あたりの移動（px）
  vy: number;
  drag: number; // 空気の抵抗（大きいほど、勢いがすぐ落ちる。0 なら無し）
  gravity: number; // 落ちる加速（1 秒あたり px）
  born: number; // 生まれる時刻（先の時刻なら、それまで見せない）
  life: number; // 消えるまで（ミリ秒）
  size: number;
  star: boolean; // 十字の星か、丸い粒か
  color: number; // 0〜2 はテーマの色、3 は白い光（ダークだけ）
  twinkle: number; // 瞬きの速さ
  phase: number;
  spin: number;
};
const MAX_GLITTER = 900; // 噴き上げのときも含めた上限
const GRAVITY = 70; // 軌跡の粒が落ちる加速（1 秒あたり px）
const RING_MS = 900;
type Ring = { x: number; y: number; born: number; reach: number; color: number; strength: number };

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
    let rings: Ring[] = [];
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
      rings = rings.filter((ring) => time - ring.born < RING_MS);
      const dark = document.documentElement.dataset.tone === "dark";
      const style = getComputedStyle(canvas);
      const colors = ["--brand-pink", "--brand-purple", "--accent", dark ? "--text" : "--brand-pink"].map((name) => style.getPropertyValue(name).trim());
      g.globalCompositeOperation = dark ? "lighter" : "source-over";
      // 光の輪：細くなりながら広がって消える
      for (const ring of rings) {
        const age = Math.max(0, (time - ring.born) / RING_MS);
        const eased = 1 - (1 - age) ** 3;
        g.globalAlpha = (1 - age) * 0.8 * ring.strength;
        g.strokeStyle = colors[ring.color];
        g.lineWidth = 1 + (1 - age) * 5;
        g.beginPath();
        g.arc(ring.x, ring.y, 6 + ring.reach * eased, 0, Math.PI * 2);
        g.stroke();
      }
      for (const bit of glitter) {
        if (time < bit.born) continue;
        const age = (time - bit.born) / bit.life;
        const seconds = (time - bit.born) / 1000;
        const travel = bit.drag ? (1 - Math.exp(-bit.drag * seconds)) / bit.drag : seconds; // 抵抗で、だんだん勢いが落ちる
        const x = bit.x + bit.vx * travel;
        const y = bit.y + bit.vy * travel + bit.gravity * seconds * seconds;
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
      if (glitter.length || rings.length) frame = window.requestAnimationFrame(draw);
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
          drag: 0,
          gravity: GRAVITY,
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
    // 粒を 1 つ作る（噴き上げ用。大きさ・形・色・瞬きはばらばら）
    function bit(x: number, y: number, vx: number, vy: number, born: number, life: number, size: number): Glitter {
      return {
        x, y, vx, vy, born, life, size,
        drag: 2.2,
        gravity: 210,
        star: Math.random() < 0.45,
        color: Math.floor(Math.random() * 4),
        twinkle: 8 + Math.random() * 18,
        phase: Math.random() * Math.PI,
        spin: (Math.random() - 0.5) * 4,
      };
    }

    // プレイリストに入れた・作ったときの「ぶわっ」
    function burst(request: DopaBurst) {
      if (document.hidden) return;
      const time = performance.now();
      const level = dopaLevels(strength.current);
      const grand = request.kind === "create" ? 1.4 : 1; // 作ったときは、もっと派手に
      const box = request.row?.getBoundingClientRect();
      const x = request.x ?? (box ? box.left + box.width / 2 : window.innerWidth / 2);
      const y = request.y ?? (box ? box.top + box.height / 2 : window.innerHeight / 2);
      // 1. 噴き上げ：上向きを多めに、全方向へ。強いものは高く、弱いものはその場で舞う
      const count = Math.round(level.burstCount * grand);
      for (let i = 0; i < count; i += 1) {
        const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * (Math.random() < 0.7 ? 1.1 : 2);
        const speed = level.burstSpeed * grand * (0.25 + Math.random() ** 0.7 * 0.85);
        glitter.push(bit(
          x + (Math.random() - 0.5) * 10,
          y + (Math.random() - 0.5) * 10,
          Math.cos(angle) * speed,
          Math.sin(angle) * speed,
          time + Math.random() * 120, // 一度に出さず、少しずつあふれさせる
          level.burstLife * (0.5 + Math.random() * 0.7),
          level.glitterSize * (0.6 + Math.random() ** 2 * 1.6),
        ));
      }
      // 2. 光の輪（2 重。2 つめは少し遅れて大きく）
      rings.push({ x, y, born: time, reach: 70 + 90 * grand * (level.burstSpeed / 620), color: 0, strength: level.sphere });
      rings.push({ x, y, born: time + 140, reach: 120 + 160 * grand * (level.burstSpeed / 620), color: 2, strength: level.sphere * 0.7 });
      // 3. 入った行を、粒が左から右へ走る
      if (box && box.width > 0) {
        const runners = Math.round(level.burstCount * 0.35 * grand);
        for (let i = 0; i < runners; i += 1) {
          const along = Math.random();
          glitter.push(bit(
            box.left + box.width * along,
            box.top + box.height * (0.15 + Math.random() * 0.7),
            (Math.random() - 0.3) * 60,
            -20 - Math.random() * 70,
            time + 180 + along * 320,
            level.burstLife * (0.35 + Math.random() * 0.4),
            level.glitterSize * (0.5 + Math.random() * 0.9),
          ));
        }
        // 4. 行がポンと光る（テーマの色で、外へ広がる光）
        const style = getComputedStyle(canvas);
        const pink = style.getPropertyValue("--brand-pink").trim();
        const accent = style.getPropertyValue("--accent").trim();
        request.row?.animate?.(
          [
            { boxShadow: `0 0 0 0 ${pink}, inset 0 0 0 1px ${accent}`, transform: "scale(1)" },
            { boxShadow: `0 0 18px 4px ${pink}, inset 0 0 0 1px ${accent}`, transform: `scale(${1 + 0.05 * grand})`, offset: 0.25 },
            { boxShadow: "0 0 0 0 transparent, inset 0 0 0 1px transparent", transform: "scale(1)" },
          ],
          { duration: 560 + 300 * grand, easing: "cubic-bezier(0.2, 0.9, 0.3, 1.2)" },
        );
      }
      if (glitter.length > MAX_GLITTER) glitter.splice(0, glitter.length - MAX_GLITTER);
      if (!frame) frame = window.requestAnimationFrame(draw);
    }

    function clear() {
      glitter = [];
      rings = [];
      last = null;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, canvas.width, canvas.height);
    }
    // 窓の外へ出たら、次に戻った場所までの間に粒を置かない
    const leave = () => {
      last = null;
    };
    const unsubscribe = subscribeDopaBursts(burst);
    document.addEventListener("pointermove", move, { passive: true });
    document.addEventListener("dragover", move, { passive: true });
    document.documentElement.addEventListener("pointerleave", leave);
    window.addEventListener("blur", clear);
    return () => {
      window.cancelAnimationFrame(frame);
      unsubscribe();
      document.removeEventListener("pointermove", move);
      document.removeEventListener("dragover", move);
      document.documentElement.removeEventListener("pointerleave", leave);
      window.removeEventListener("blur", clear);
    };
  }, [active]);

  return active ? <canvas ref={canvasRef} className="dopa-pointer-trail" aria-hidden="true" /> : null;
}
