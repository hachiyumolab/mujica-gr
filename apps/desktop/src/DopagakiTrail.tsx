// D.P.G.K.モードのグリッター：マウスの軌跡と、プレイリストに入れた・作ったときの「ぶわっ」。
// 軌跡は、カーソルの通ったあとに粒をこぼす。粒は大きさ・形・色がばらばらで、瞬きながら少し舞って落ち、消える。線は引かない。
// プレイリストに入れると、運んだものが行へ吸い込まれ、行が受け止めて弾み、グリッターが舞う（詳しくは burst）。
// 画面の一番手前に描くが、クリックは下の部品に通す。粒が消えきったら描くのをやめる。ドラッグ中（dragover）も出す。
import { useEffect, useRef } from "react";
import { useDopagaki, useDopagakiActive } from "./Dopagaki";
import { currentMotif, glyphOf, type Motif } from "./dopagakiBackdrop";
import { subscribeDopaBursts, type DopaBurst, type DopaSnapshot } from "./dopagakiBus";
import { dopaLevels } from "./dopagakiSpace";
import { t } from "./i18n";
import { appHidden } from "./appVisibility";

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
  color: number; // 0〜2 はテーマの色、3 は白い光（ダークだけ）、4・5 は限界突破の虹色
  twinkle: number; // 瞬きの速さ
  phase: number;
  spin: number;
  heart?: boolean; // ハートの形（お気に入りに入れたとき）。テーマの着せ替えに関係なく、ふわっと上がる
};
const MAX_GLITTER = 1400;
const RAINBOW = [0, 4, 5, 2, 1]; // 限界突破の軌跡は、ピンク → 黄 → 緑 → 水色 → 紫の順に並べる // 噴き上げのときも含めた上限
// 粒の上下の動きの向きと強さ（1 は落ちる。負なら上がる）。泡は浮かび、湯気はゆっくり上がり、蛍はほとんど落ちない
const LIFT: Record<Motif, number> = { galaxy: 1, terminal: 1, ocean: -1.4, latte: -0.7, forest: -0.15 };
const GRAVITY = 70; // 軌跡の粒が落ちる加速（1 秒あたり px）
const RING_MS = 900;
const SCAN_MS = 520;
type Ring = { x: number; y: number; born: number; reach: number; color: number; strength: number; shrink?: boolean }; // shrink：外から内へ閉じる
type Streak = { x: number; y: number; angle: number; born: number; reach: number; width: number; color: number; ms: number }; // 一方向へ走る光の筋
type Orbit = { x: number; y: number; radius: number; born: number; color: number; ms: number }; // ボタンのまわりを一周する光
type Mix = { x: number; y: number; edge: number; half: number; born: number; ms: number; reach: number; strength: number }; // オートミックス：交わる 2 本の光
type Dissolve = { element: HTMLElement; rect: DOMRect; born: number; ms: number; total: number; made: number }; // 崩れて消える写し
const DISSOLVE_DELAY = 90; // 崩れ始める前に、一瞬だけ光る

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
    let streaks: Streak[] = [];
    let orbits: Orbit[] = [];
    let dissolves: Dissolve[] = [];
    let mixes: Mix[] = [];
    let owed = 0; // まだこぼしていない粒の端数
    let alive = true; // 片付けたあとに、予約していた演出（setTimeout）を動かさないための印
    let rainbow = 0; // 虹色の何番目まで使ったか
    let last: { x: number; y: number; time: number } | null = null;
    let frame = 0;

    // 4 本の光が伸びる星（真ん中が太く、先がとがる）
    // 着せ替えの粒：ビーチは泡、森は蛍、カフェはミルクの泡、端末は文字（色は fillStyle に入れておく）
    function speck(motif: Motif, x: number, y: number, size: number, bit: Glitter, seconds: number) {
      if (motif === "ocean") {
        g.strokeStyle = g.fillStyle;
        g.lineWidth = 1;
        g.beginPath();
        g.arc(x, y, size * 1.1, 0, Math.PI * 2);
        g.stroke();
        g.beginPath();
        g.arc(x - size * 0.4, y - size * 0.4, size * 0.3, 0, Math.PI * 2);
        g.fill();
      } else if (motif === "forest") {
        const reach = size * 3.4;
        const color = String(g.fillStyle);
        const halo = g.createRadialGradient(x, y, 0, x, y, reach);
        halo.addColorStop(0, color);
        halo.addColorStop(1, "transparent");
        const alpha = g.globalAlpha;
        g.globalAlpha = alpha * 0.5;
        g.fillStyle = halo;
        g.fillRect(x - reach, y - reach, reach * 2, reach * 2);
        g.globalAlpha = alpha;
        g.fillStyle = color;
        g.beginPath();
        g.arc(x, y, size * 0.6, 0, Math.PI * 2);
        g.fill();
      } else if (motif === "latte") {
        const alpha = g.globalAlpha;
        g.globalAlpha = alpha * 0.75;
        g.beginPath();
        g.arc(x, y, size * 1.05, 0, Math.PI * 2);
        g.fill();
        g.globalAlpha = alpha;
      } else {
        g.font = `${Math.round(size * 4.2)}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
        g.textAlign = "center";
        g.textBaseline = "middle";
        g.fillText(glyphOf(bit.phase * 10 + Math.floor(seconds * 8)), x, y); // 文字は落ちながら、ぱらぱら変わる
      }
    }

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

    // 小さなハート（中心 x, y、s はおおよその半径）
    function heartShape(x: number, y: number, s: number) {
      g.beginPath();
      g.moveTo(x, y + s * 0.9);
      g.bezierCurveTo(x - s * 1.6, y - s * 0.1, x - s * 0.8, y - s * 1.4, x, y - s * 0.5);
      g.bezierCurveTo(x + s * 0.8, y - s * 1.4, x + s * 1.6, y - s * 0.1, x, y + s * 0.9);
      g.fill();
    }

    function draw() {
      frame = 0;
      const time = performance.now();
      const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
      // 実際に画面に出ている大きさで描く（window.innerHeight と食い違う環境でも、座標がずれないように）
      const width = canvas.clientWidth || window.innerWidth;
      const height = canvas.clientHeight || window.innerHeight;
      if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);
      }
      g.setTransform(ratio, 0, 0, ratio, 0, 0);
      g.clearRect(0, 0, width, height);
      glitter = glitter.filter((bit) => time - bit.born < bit.life);
      rings = rings.filter((ring) => time - ring.born < RING_MS);
      scans = scans.filter((scan) => time - scan.born < SCAN_MS);
      streaks = streaks.filter((streak) => time - streak.born < streak.ms);
      orbits = orbits.filter((orbit) => time - orbit.born < orbit.ms);
      mixes = mixes.filter((mix) => time - mix.born < mix.ms);
      crumble(time);
      const dark = document.documentElement.dataset.tone === "dark";
      const style = getComputedStyle(canvas);
      // 0〜3 はいつもの色、4・5 は限界突破の虹色に足す色
      // 6・7 はお気に入り（ハート）とスター（星）の色
      const colors = ["--dopa-3", "--dopa-2", "--dopa-1", dark ? "--text" : "--dopa-3", "--warning", "--success", "--mark-like", "--mark-star"].map((name) => style.getPropertyValue(name).trim());
      g.globalCompositeOperation = dark ? "lighter" : "source-over";
      // 新しい行が開くときの光の線：真ん中から左右へ伸びて消える
      for (const scan of scans) {
        const age = Math.max(0, (time - scan.born) / SCAN_MS);
        const half = (scan.width / 2) * (1 - (1 - Math.min(1, age * 2.2)) ** 3);
        const line = g.createLinearGradient(scan.x - half, 0, scan.x + half, 0);
        line.addColorStop(0, "transparent");
        line.addColorStop(0.5, colors[3]);
        line.addColorStop(1, "transparent");
        g.globalAlpha = 1 - age;
        g.fillStyle = line;
        g.fillRect(scan.x - half, scan.y - 1.5, half * 2, 3);
      }
      // 光の輪：細くなりながら広がって消える
      for (const ring of rings) {
        const age = Math.max(0, (time - ring.born) / RING_MS);
        const eased = 1 - (1 - age) ** 3;
        g.globalAlpha = (1 - age) * 0.8 * ring.strength;
        g.strokeStyle = colors[ring.color];
        g.lineWidth = 1 + (1 - age) * 5;
        g.beginPath();
        g.arc(ring.x, ring.y, ring.shrink ? 2 + ring.reach * (1 - eased) : 6 + ring.reach * eased, 0, Math.PI * 2);
        g.stroke();
      }
      // 光の筋：頭が走り、尾が追いかけて細くなる
      for (const streak of streaks) {
        const age = Math.max(0, (time - streak.born) / streak.ms);
        if (time < streak.born) continue;
        const head = streak.reach * (1 - (1 - age) ** 3);
        const tail = Math.max(0, head - streak.reach * 0.55 * (1 - age * 0.6));
        const cos = Math.cos(streak.angle);
        const sin = Math.sin(streak.angle);
        const line = g.createLinearGradient(streak.x + cos * tail, streak.y + sin * tail, streak.x + cos * head, streak.y + sin * head);
        line.addColorStop(0, "transparent");
        line.addColorStop(1, colors[streak.color]);
        g.strokeStyle = line;
        g.lineCap = "round";
        // 太く淡いにじみと、細く明るい芯を重ねる
        for (const [widen, alpha] of [[3.5, 0.3], [1, 1]] as const) {
          g.globalAlpha = (1 - age) * alpha;
          g.lineWidth = streak.width * widen * (1 - age * 0.6);
          g.beginPath();
          g.moveTo(streak.x + cos * tail, streak.y + sin * tail);
          g.lineTo(streak.x + cos * head, streak.y + sin * head);
          g.stroke();
        }
      }
      // オートミックス：ボタンの左右へ、ピンクと水色の 2 本の光の波が伸びる。
      // 2 本の波が交わりながら 1 本に溶け合う。
      for (const mix of mixes) {
        const age = Math.max(0, (time - mix.born) / mix.ms);
        const grow = 1 - (1 - Math.min(1, age * 1.6)) ** 3; // 伸びる
        const fade = age < 0.7 ? 1 : 1 - (age - 0.7) / 0.3;
        const spread = (1 - age) ** 1.5;
        const amplitude = 4 + mix.half * 0.9 * spread;
        const length = Math.max(1, mix.reach * grow);
        for (const side of [-1, 1]) {
          for (const [wave, color] of [[0, 0], [1, 2]] as const) {
            g.strokeStyle = colors[color];
            g.lineCap = "round";
            for (const [width, alpha] of [[7, 0.18], [2, 0.95]] as const) {
              g.globalAlpha = fade * alpha * mix.strength;
              g.lineWidth = width * (1 - age * 0.4);
              g.beginPath();
              for (let step = 0; step <= 28; step += 1) {
                const along = (step / 28) * length;
                const taper = Math.sin(Math.min(1, along / length) * Math.PI) ** 0.6; // 両端は細く寄せる
                const phase = along / 34 - (time - mix.born) / 90 + (wave ? Math.PI : 0); // 2 本は逆の位相で交わる
                const x = mix.x + side * (mix.edge + along); // ボタンの両端から外へ
                const y = mix.y + Math.sin(phase) * amplitude * taper;
                if (step === 0) g.moveTo(x, y);
                else g.lineTo(x, y);
              }
              g.stroke();
            }
          }
        }
        // 溶け合った瞬間に真ん中で光る。
        if (age > 0.55 && age < 0.85) {
          const flash = Math.sin(((age - 0.55) / 0.3) * Math.PI);
          const halo = g.createRadialGradient(mix.x, mix.y, 0, mix.x, mix.y, mix.half * 2.2);
          halo.addColorStop(0, colors[3]);
          halo.addColorStop(1, "transparent");
          g.globalAlpha = flash * 0.5 * mix.strength;
          g.fillStyle = halo;
          g.fillRect(mix.x - mix.half * 2.2, mix.y - mix.half * 2.2, mix.half * 4.4, mix.half * 4.4);
        }
      }
      // 一周する光：彗星のように、頭が明るく、尾が薄い
      for (const orbit of orbits) {
        const age = Math.max(0, (time - orbit.born) / orbit.ms);
        const head = -Math.PI / 2 + Math.PI * 2 * (1 - (1 - age) ** 2);
        g.strokeStyle = colors[orbit.color];
        g.lineCap = "round";
        for (let i = 0; i < 6; i += 1) {
          g.globalAlpha = (1 - age ** 3) * ((i + 1) / 6);
          g.lineWidth = 1.5 + i * 0.8;
          g.beginPath();
          g.arc(orbit.x, orbit.y, orbit.radius, head - 1.3 + i * 0.2, head - 1.1 + i * 0.2);
          g.stroke();
        }
      }
      const motif = currentMotif(); // スキンごとに、粒の形と動きを着せ替える
      const lift = LIFT[motif];
      for (const bit of glitter) {
        if (time < bit.born) continue;
        const age = (time - bit.born) / bit.life;
        const seconds = (time - bit.born) / 1000;
        const travel = bit.drag ? (1 - Math.exp(-bit.drag * seconds)) / bit.drag : seconds; // 抵抗で、だんだん勢いが落ちる
        const sway = motif === "galaxy" || motif === "terminal" ? 0 : Math.sin(seconds * 3 + bit.phase) * bit.size * 1.6; // 泡・蛍・湯気はゆらゆら
        const x = bit.x + bit.vx * travel + sway;
        const y = bit.y + bit.vy * travel + bit.gravity * (bit.heart ? 1 : lift) * seconds * seconds;
        const blink = motif === "forest" ? 0.35 : 1; // 蛍はゆっくり明滅する
        const shine = 0.3 + 0.7 * Math.abs(Math.sin(bit.phase + seconds * bit.twinkle * blink)); // 瞬き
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
        if (bit.heart) heartShape(x, y, size * 1.7);
        else if (motif !== "galaxy") speck(motif, x, y, size, bit, seconds);
        else if (bit.star) sparkle(x, y, size, bit.spin * seconds);
        else {
          g.beginPath();
          g.arc(x, y, size * 0.75, 0, Math.PI * 2);
          g.fill();
        }
      }
      if (glitter.length || rings.length || scans.length || streaks.length || orbits.length || dissolves.length || mixes.length) frame = window.requestAnimationFrame(draw);
    }

    function move(event: MouseEvent) {
      if (appHidden()) return;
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
          color: level.limit ? RAINBOW[(rainbow++ >> 1) % RAINBOW.length] : Math.floor(Math.random() * 4),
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
        color: Math.floor(Math.random() * (dopaLevels(strength.current).limit ? 6 : 4)),
        twinkle: 8 + Math.random() * 18,
        phase: Math.random() * Math.PI,
        spin: (Math.random() - 0.5) * 4,
      };
    }

    const floating = new Set<HTMLElement>(); // 飛んでいるカードと、浮かんでいるバッジ（外すときに片付ける）
    let scans: { x: number; y: number; width: number; born: number }[] = []; // 新しい行が開くときの、横に走る光

    // 文字の部品を、画面の一番手前に一時的に置く
    function overlay(className: string, text: string) {
      const element = document.createElement("div");
      element.className = className;
      element.textContent = text;
      element.setAttribute("aria-hidden", "true");
      document.body.append(element);
      floating.add(element);
      return element;
    }

    // 行のアイコンの真ん中（無ければ行の真ん中）
    function anchorOf(row: Element | null | undefined) {
      const box = (row?.querySelector(".ic") ?? row)?.getBoundingClientRect();
      return box && box.width > 0 ? { x: box.left + box.width / 2, y: box.top + box.height / 2 } : null;
    }

    // プレイリストに入れた・作ったときの演出。予兆（運んでいる間に行が寄ってきて光る）は Dopagaki.css。
    // 1. 吸い込み：運んだものの名前のカードが、弧を描いて、だんだん速く行のアイコンへ吸い込まれる
    // 2. 受け止め：行がむにっと受け止めて弾み、光る。「+3 曲」のバッジが浮かぶ（作ったときは、行が光の線から開く）
    // 3. 余韻：吸い込まれたところからグリッターが舞い、光の輪が広がり、行を粒が走る
    function burst(request: DopaBurst) {
      if (appHidden()) return;
      if (request.kind === "remove") {
        if (request.snapshot) dissolve(request.snapshot);
        return;
      }
      if (request.kind === "press") {
        press(request);
        return;
      }
      if (request.kind === "correct") {
        celebrate(request);
        return;
      }
      const to = anchorOf(request.row) ?? { x: request.x ?? window.innerWidth / 2, y: request.y ?? window.innerHeight / 2 };
      const from = { x: request.x ?? to.x, y: request.y ?? to.y };
      const distance = Math.hypot(to.x - from.x, to.y - from.y);
      if (request.label && distance > 12) {
        const ms = Math.min(560, 280 + distance * 0.5);
        fly(request.label, from, to, ms);
        window.setTimeout(() => {
          if (alive) arrive(request, to);
        }, ms);
      } else {
        arrive(request, to);
      }
    }

    function fly(label: string, from: { x: number; y: number }, to: { x: number; y: number }, ms: number) {
      const card = overlay("dopa-flyer", label);
      // 弧：途中を上へ持ち上げる（2 次ベジェ曲線）
      const lift = Math.min(120, 40 + Math.hypot(to.x - from.x, to.y - from.y) * 0.35);
      const control = { x: (from.x + to.x) / 2, y: Math.min(from.y, to.y) - lift };
      const pointAt = (t: number) => ({
        x: (1 - t) ** 2 * from.x + 2 * (1 - t) * t * control.x + t * t * to.x,
        y: (1 - t) ** 2 * from.y + 2 * (1 - t) * t * control.y + t * t * to.y,
      });
      const frames = Array.from({ length: 9 }, (_, i) => {
        const t = i / 8;
        const { x, y } = pointAt(t);
        return {
          transform: `translate(${x}px, ${y}px) translate(-50%, -50%) scale(${1 - 0.85 * t ** 1.6}) rotate(${-10 * t}deg)`,
          opacity: t < 0.85 ? 1 : 1 - (t - 0.85) / 0.15,
        };
      });
      // だんだん速く（吸い込まれる）
      const motion = card.animate(frames, { duration: ms, easing: "cubic-bezier(0.55, 0, 0.75, 0.35)", fill: "forwards" });
      const done = () => {
        card.remove();
        floating.delete(card);
      };
      motion.onfinish = done;
      window.setTimeout(done, ms + 200); // 動きが止められても、カードを残さない
      // 飛んだ跡に、細かいグリッターをこぼす
      const time = performance.now();
      const level = dopaLevels(strength.current);
      for (let i = 0; i < 18; i += 1) {
        const t = i / 17;
        const { x, y } = pointAt(t);
        glitter.push(bit(x, y, (Math.random() - 0.5) * 40, (Math.random() - 0.5) * 40, time + ms * Math.sqrt(t) * 0.95, level.glitterLife * 0.8, level.glitterSize * (0.5 + Math.random() * 0.6)));
      }
      if (!frame) frame = window.requestAnimationFrame(draw);
    }

    // ゲームの正解：答えが出た場所（ジャケット）の中心から、全方向へグリッターが広がり、光の輪が走る。
    // 連続正解（count）が増えるほど、粒が増え、勢いが増し、輪が重なる（3 連続で 2 重、5 連続で 3 重）。不正解では何も起きない（落ち込ませない）
    function celebrate(request: DopaBurst) {
      const time = performance.now();
      const level = dopaLevels(strength.current);
      const at = { x: request.x ?? window.innerWidth / 2, y: request.y ?? window.innerHeight / 2 };
      const streak = Math.max(1, request.count ?? 1);
      const grand = Math.min(2, 0.8 + (streak - 1) * 0.15);
      const count = Math.round(level.burstCount * grand * 0.9);
      for (let i = 0; i < count; i += 1) {
        const angle = Math.random() * Math.PI * 2;
        const speed = level.burstSpeed * grand * (0.3 + Math.random() ** 0.7 * 0.9);
        glitter.push(bit(
          at.x + Math.cos(angle) * 20,
          at.y + Math.sin(angle) * 20,
          Math.cos(angle) * speed,
          Math.sin(angle) * speed - 40, // 少し上向きに偏らせる
          time + Math.random() * 140,
          level.burstLife * (0.5 + Math.random() * 0.7),
          level.glitterSize * (0.6 + Math.random() ** 2 * 1.6),
        ));
      }
      const reach = (90 + 110 * grand) * (level.burstSpeed / 620 * 0.6 + 0.4);
      rings.push({ x: at.x, y: at.y, born: time, reach, color: 0, strength: level.sphere });
      if (streak >= 3) rings.push({ x: at.x, y: at.y, born: time + 120, reach: reach * 1.5, color: 2, strength: level.sphere * 0.8 });
      if (streak >= 5) rings.push({ x: at.x, y: at.y, born: time + 240, reach: reach * 2.1, color: 1, strength: level.sphere * 0.6 });
      if (glitter.length > MAX_GLITTER) glitter.splice(0, glitter.length - MAX_GLITTER);
      if (!frame) frame = window.requestAnimationFrame(draw);
    }

    function arrive(request: DopaBurst, fallback: { x: number; y: number }) {
      const time = performance.now();
      const level = dopaLevels(strength.current);
      const row = request.row && request.row.isConnected ? request.row : null;
      const grand = request.kind === "create" ? 1.4 : request.count === 0 ? 0.35 : 1; // 作ったときは派手に、すでに入っていたなら控えめに
      const at = anchorOf(row) ?? fallback;
      const box = row?.getBoundingClientRect();
      const style = getComputedStyle(canvas);
      const pink = style.getPropertyValue("--dopa-3").trim();
      const accent = style.getPropertyValue("--dopa-1").trim();

      // 余韻：グリッターが舞い上がる（上向きを多めに、全方向へ）
      const count = Math.round(level.burstCount * grand);
      for (let i = 0; i < count; i += 1) {
        const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * (Math.random() < 0.7 ? 1.1 : 2);
        const speed = level.burstSpeed * grand * (0.25 + Math.random() ** 0.7 * 0.85);
        glitter.push(bit(
          at.x + (Math.random() - 0.5) * 10,
          at.y + (Math.random() - 0.5) * 10,
          Math.cos(angle) * speed,
          Math.sin(angle) * speed,
          time + Math.random() * 120, // 一度に出さず、少しずつあふれさせる
          level.burstLife * (0.5 + Math.random() * 0.7),
          level.glitterSize * (0.6 + Math.random() ** 2 * 1.6),
        ));
      }
      // 光の輪（2 重。2 つめは少し遅れて大きく）
      rings.push({ x: at.x, y: at.y, born: time, reach: (70 + 90 * grand * (level.burstSpeed / 620)) * Math.min(1, grand + 0.3), color: 0, strength: level.sphere });
      rings.push({ x: at.x, y: at.y, born: time + 140, reach: (120 + 160 * grand * (level.burstSpeed / 620)) * Math.min(1, grand + 0.3), color: 2, strength: level.sphere * 0.7 });

      if (box && box.width > 0 && row) {
        // 行を、粒が左から右へ走る
        const runners = Math.round(level.burstCount * 0.35 * grand);
        for (let i = 0; i < runners; i += 1) {
          const along = Math.random();
          glitter.push(bit(
            box.left + box.width * along,
            box.top + box.height * (0.15 + Math.random() * 0.7),
            (Math.random() - 0.3) * 60,
            -20 - Math.random() * 70,
            time + 120 + along * 320,
            level.burstLife * (0.35 + Math.random() * 0.4),
            level.glitterSize * (0.5 + Math.random() * 0.9),
          ));
        }
        if (request.kind === "create") {
          // 新しい行は、横に走る光の線から上下に開く
          scans.push({ x: box.left + box.width / 2, y: box.top + box.height / 2, width: box.width + 40, born: time });
          row.animate(
            [
              { clipPath: "inset(50% 0 50% 0 round 10px)", filter: "brightness(2.2)" },
              { clipPath: "inset(0 0 0 0 round 10px)", filter: "brightness(1)" },
            ],
            { duration: 340, delay: 120, easing: "cubic-bezier(0.2, 0.9, 0.3, 1)", fill: "backwards" },
          );
        }
        // 受け止め：つぶれて、伸びて、落ち着く（ばねの弾み）。縁が光る
        const squash = 0.14 * Math.min(1, grand);
        row.animate(
          [
            { transform: "scale(1, 1)", boxShadow: `0 0 0 0 ${pink}, inset 0 0 0 1px ${accent}` },
            { transform: `scale(${1 + squash * 0.45}, ${1 - squash})`, boxShadow: `0 0 22px 4px ${pink}, inset 0 0 0 1px ${accent}`, offset: 0.16 },
            { transform: `scale(${1 - squash * 0.15}, ${1 + squash * 0.45})`, offset: 0.4 },
            { transform: `scale(${1 + squash * 0.05}, ${1 - squash * 0.1})`, offset: 0.64 },
            { transform: "scale(1, 1)", boxShadow: "0 0 0 0 transparent, inset 0 0 0 1px transparent" },
          ],
          { duration: 700 + 200 * grand, delay: request.kind === "create" ? 300 : 0, easing: "ease-out" },
        );
        // 「+3 曲」のバッジが、行の右から浮かんで消える
        const added = request.count ?? 0;
        const text = request.kind === "create" ? (added > 0 ? t("dopa.badgeNewCount", { count: added }) : t("dopa.badgeNew")) : added > 0 ? t("dopa.badgeAdded", { count: added }) : t("dopa.badgeAlready");
        const badge = overlay("dopa-badge", text);
        badge.style.left = `${box.right - 8}px`;
        badge.style.top = `${box.top + box.height / 2}px`;
        const rise = badge.animate(
          [
            { opacity: 0, transform: "translate(-100%, -50%) scale(0.6)" },
            { opacity: 1, transform: "translate(-100%, -95%) scale(1.1)", offset: 0.16 },
            { opacity: 1, transform: "translate(-100%, -125%) scale(1)", offset: 0.7 },
            { opacity: 0, transform: "translate(-100%, -175%) scale(0.96)" },
          ],
          { duration: 1400, delay: request.kind === "create" ? 300 : 80, easing: "cubic-bezier(0.2, 0.8, 0.3, 1)", fill: "both" },
        );
        const gone = () => {
          badge.remove();
          floating.delete(badge);
        };
        rise.onfinish = gone;
        window.setTimeout(gone, 2000);
      }
      if (glitter.length > MAX_GLITTER) glitter.splice(0, glitter.length - MAX_GLITTER);
      if (!frame) frame = window.requestAnimationFrame(draw);
    }

    // ===== 消したとき：写しが一瞬光り、左から右へグリッターになって崩れ、最後に光の輪が内側へ閉じる =====
    function dissolve(snapshot: DopaSnapshot) {
      const level = dopaLevels(strength.current);
      const { element, rect } = snapshot;
      element.style.zIndex = "87"; // グリッター（88）の下
      document.body.append(element);
      floating.add(element);
      const size = Math.min(1.5, Math.max(0.5, (rect.width * rect.height) / (240 * 40)));
      dissolves.push({ element, rect, born: performance.now(), ms: 520 + Math.min(500, rect.width * 1.2), total: Math.round(level.burstCount * 0.8 * size), made: 0 });
      if (!frame) frame = window.requestAnimationFrame(draw);
    }

    // 崩れている写しを進める（描くたびに呼ぶ）
    function crumble(time: number) {
      if (!dissolves.length) return;
      const level = dopaLevels(strength.current);
      for (const item of dissolves) {
        const age = time - item.born;
        const progress = Math.max(0, Math.min(1, (age - DISSOLVE_DELAY) / item.ms));
        const glow = age < DISSOLVE_DELAY ? age / DISSOLVE_DELAY : 1 - progress;
        item.element.style.filter = `brightness(${1 + 0.5 * glow}) saturate(${1 + glow})`;
        item.element.style.clipPath = `inset(0 0 0 ${progress * 100}%)`;
        // 崩れていく縁から、グリッターがさらさらとこぼれ、右上へ流されて落ちる
        const due = Math.round(item.total * progress);
        for (; item.made < due; item.made += 1) {
          const edge = item.rect.left + item.rect.width * (item.made / item.total);
          glitter.push({
            ...bit(edge + (Math.random() - 0.5) * 8, item.rect.top + Math.random() * item.rect.height,
              40 + Math.random() * 140, -30 - Math.random() * 90, time, level.burstLife * (0.45 + Math.random() * 0.5),
              level.glitterSize * (0.5 + Math.random() ** 2 * 1.3)),
            gravity: 120,
          });
        }
        if (progress >= 1) {
          item.element.remove();
          floating.delete(item.element);
          const x = item.rect.left + item.rect.width / 2;
          const y = item.rect.top + item.rect.height / 2;
          const reach = Math.min(160, Math.max(item.rect.width, item.rect.height) * 0.6);
          rings.push({ x, y, born: time, reach, color: 0, strength: level.sphere, shrink: true });
          rings.push({ x, y, born: time + 110, reach: reach * 0.6, color: 2, strength: level.sphere * 0.7, shrink: true });
        }
      }
      dissolves = dissolves.filter((item) => item.element.isConnected);
      if (glitter.length > MAX_GLITTER) glitter.splice(0, glitter.length - MAX_GLITTER);
    }

    // ===== ボタンごとの光り方：再生＝光の輪、曲送り＝進む向きへの筋、シャッフル＝交差する筋、リピート＝一周する光、削除＝閉じる光 =====
    function press(request: DopaBurst) {
      const time = performance.now();
      const level = dopaLevels(strength.current);
      const box = request.row?.getBoundingClientRect();
      const x = box ? box.left + box.width / 2 : request.x ?? 0;
      const y = box ? box.top + box.height / 2 : request.y ?? 0;
      const half = box ? Math.max(box.width, box.height) / 2 : 16;
      const far = (60 + 140 * (level.burstSpeed / 620)) * (level.limit ? 1.4 : 1); // 強くするほど遠くまで伸びる
      const strong = level.sphere;
      switch (request.press) {
        case "play":
          rings.push({ x, y, born: time, reach: far * 0.7, color: 2, strength: strong });
          rings.push({ x, y, born: time + 120, reach: far, color: 0, strength: strong * 0.7 });
          sprinkle(x, y, half, Math.round(level.burstCount * 0.18), level, time);
          break;
        case "pause":
          rings.push({ x, y, born: time, reach: half + 26, color: 1, strength: strong, shrink: true });
          break;
        case "next":
        case "prev": {
          const direction = request.press === "next" ? 0 : Math.PI;
          for (const [offset, color, delay] of [[-6, 0, 40], [0, 2, 0], [6, 1, 70]] as const) {
            streaks.push({ x: x + Math.cos(direction) * half, y: y + offset, angle: direction, born: time + delay, reach: far * (offset ? 0.75 : 1.1), width: offset ? 2.5 : 4, color, ms: 480 });
          }
          sprinkle(x + Math.cos(direction) * half, y, 4, Math.round(level.burstCount * 0.08), level, time, direction);
          break;
        }
        case "shuffle":
          for (const [tilt, color] of [[0.42, 0], [-0.42, 2]] as const) {
            const start = half + far * 0.35;
            streaks.push({ x: x - Math.cos(tilt) * start, y: y - Math.sin(tilt) * start, angle: tilt, born: time, reach: start * 2, width: 3.5, color, ms: 520 });
          }
          sprinkle(x, y, half, Math.round(level.burstCount * 0.08), level, time + 200);
          break;
        case "shuffle-off":
          // 交差していた 2 本が、平行にそろって流れる
          for (const [offset, color] of [[-8, 0], [8, 2]] as const) {
            const start = half + far * 0.35;
            streaks.push({ x: x - start, y: y + offset, angle: 0, born: time, reach: start * 2, width: 3.5, color, ms: 520 });
          }
          break;
        case "like": {
          // お気に入り：ハートの色の輪が広がり、小さなハートがふわっと舞い上がる
          rings.push({ x, y, born: time, reach: half + 26 + far * 0.15, color: 6, strength: strong });
          const count = 6 + Math.round(level.burstCount * 0.04);
          for (let i = 0; i < count; i += 1) {
            const angle = -Math.PI / 2 + (Math.random() - 0.5) * 1.7;
            const speed = (70 + Math.random() * 90) * (0.6 + level.burstSpeed / 1240);
            glitter.push({
              ...bit(x + Math.cos(angle) * half * 0.6, y + Math.sin(angle) * half * 0.6, Math.cos(angle) * speed, Math.sin(angle) * speed,
                time + i * 30, level.burstLife * 0.9, level.glitterSize * (1.3 + Math.random() * 0.9)),
              heart: true, star: false, color: 6, gravity: -50, drag: 1.4,
            });
          }
          break;
        }
        case "like-off":
          // お気に入りから外す：輪が内へ閉じ、ハートが 1 つ、しぼみながら落ちる
          rings.push({ x, y, born: time, reach: half + 22, color: 6, strength: strong * 0.6, shrink: true });
          glitter.push({ ...bit(x, y, 0, 20, time, 700, level.glitterSize * 2.2), heart: true, star: false, color: 6, gravity: 180, drag: 3 });
          break;
        case "star":
          // スター：星の 5 つの先へ光の筋が走り、きらめきが散る
          for (let k = 0; k < 5; k += 1) {
            streaks.push({ x, y, angle: -Math.PI / 2 + (k * Math.PI * 2) / 5, born: time + k * 25, reach: half + far * 0.7, width: 3, color: k % 2 ? 2 : 7, ms: 540 });
          }
          rings.push({ x, y, born: time + 60, reach: half + 30, color: 7, strength: strong * 0.8 });
          for (let i = 0; i < 6 + Math.round(level.burstCount * 0.05); i += 1) {
            const angle = Math.random() * Math.PI * 2;
            const speed = level.burstSpeed * 0.35 * (0.3 + Math.random() * 0.7);
            glitter.push({
              ...bit(x + Math.cos(angle) * half, y + Math.sin(angle) * half, Math.cos(angle) * speed, Math.sin(angle) * speed,
                time + 120 + Math.random() * 80, level.burstLife * 0.6, level.glitterSize * (0.8 + Math.random())),
              star: true, color: Math.random() < 0.6 ? 7 : 3,
            });
          }
          break;
        case "star-off":
          // スターを外す：光が星の中心へ閉じて消える
          rings.push({ x, y, born: time, reach: half + 26, color: 7, strength: strong * 0.6, shrink: true });
          break;
        case "repeat":
          orbits.push({ x, y, radius: half + 6, born: time, color: 2, ms: 620 });
          sprinkle(x, y, half + 6, Math.round(level.burstCount * 0.06), level, time + 560);
          if (level.limit) orbits.push({ x, y, radius: half + 14, born: time + 120, color: 0, ms: 600 });
          break;
        case "automix": {
          const width = box ? box.width / 2 : 40;
          mixes.push({ x, y, edge: width, half: Math.min(14, half * 0.6), born: time, ms: 1050, reach: Math.max(width, far * 0.9), strength: strong });
          sprinkle(x, y, width * 0.5, Math.round(level.burstCount * 0.16), level, time + 650);
          break;
        }
        case "mix-off":
          // 光が内側へ引いて消える。
          rings.push({ x, y, born: time, reach: half + 24, color: 0, strength: strong * 0.55, shrink: true });
          break;
        case "remix":
          // 輪の上を光が一周し、斜めの3方向に時間差で筋が走る。
          orbits.push({ x, y, radius: half + 8, born: time, color: 2, ms: 720 });
          for (const [angle, color, delay] of [[-0.52, 0, 45], [Math.PI + 0.28, 1, 120], [0.42, 2, 195]] as const) {
            streaks.push({ x, y, angle, born: time + delay, reach: far * 0.85, width: 3, color, ms: 460 });
          }
          sprinkle(x, y, half * 0.55, Math.round(level.burstCount * 0.27), level, time + 140);
          break;
        case "remove":
          rings.push({ x, y, born: time, reach: half + 34, color: 0, strength: strong, shrink: true });
          rings.push({ x, y, born: time + 90, reach: half + 18, color: 1, strength: strong * 0.7, shrink: true });
          break;
      }
      if (!frame) frame = window.requestAnimationFrame(draw);
    }

    // ボタンのまわりから、少しだけグリッターを散らす
    // toward を渡すと、その向きへ寄せて散らす
    function sprinkle(x: number, y: number, half: number, count: number, level: ReturnType<typeof dopaLevels>, time: number, toward?: number) {
      for (let i = 0; i < count; i += 1) {
        const angle = toward === undefined ? Math.random() * Math.PI * 2 : toward + (Math.random() - 0.5) * 0.9;
        const speed = level.burstSpeed * 0.45 * (0.3 + Math.random() * 0.7);
        glitter.push(bit(x + Math.cos(angle) * half, y + Math.sin(angle) * half, Math.cos(angle) * speed, Math.sin(angle) * speed,
          time + Math.random() * 60, level.burstLife * 0.5, level.glitterSize * (0.5 + Math.random())));
      }
    }

    function clear() {
      glitter = [];
      rings = [];
      scans = [];
      streaks = [];
      orbits = [];
      mixes = [];
      dissolves.forEach((item) => {
        item.element.remove();
        floating.delete(item.element);
      });
      dissolves = [];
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
      alive = false;
      window.cancelAnimationFrame(frame);
      unsubscribe();
      floating.forEach((element) => element.remove());
      document.removeEventListener("pointermove", move);
      document.removeEventListener("dragover", move);
      document.documentElement.removeEventListener("pointerleave", leave);
      window.removeEventListener("blur", clear);
    };
  }, [active]);

  return active ? <canvas ref={canvasRef} className="dopa-pointer-trail" aria-hidden="true" /> : null;
}
