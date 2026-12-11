// D.P.G.K.モードの宇宙：アプリの一番奥に、星・星雲・音で歪む線の球体・破片を描き、手前のパネルを半透明にする。
// 背景の主役はマウスに合わせて向きを変え、再生中は拍で弾かれる（ばねの動き）。
// 動きの大きさは曲のノリ（audioProfile の drive）でも変わり、ドンシャン系は大きく、しんみり系は控えめになる。音は Dopagaki.tsx の描画ループから受け取る（再生の経路には触らない）。
// 一時停止中も、窓が見える間は背景をゆっくり動かす。
import { useEffect, useRef } from "react";
import { useDopagaki, useDopagakiActive } from "./Dopagaki";
import { subscribeDopaFrames } from "./dopagakiBus";
import { currentMotif, drawBackdrop, drawShard } from "./dopagakiBackdrop";
import { drawLimitRibbons, themedCenter } from "./dopagakiCenter";
import { createDrifters, drawDrifter } from "./dopagakiDrifters";
import { useArtworkTint } from "./dopagakiTint";
import { beamsAt, HIT_AGE, LASER_PATTERNS, scanBeam, segment, veilEnvelope, type LaserPattern } from "./dopagakiLaser";
import { dopaLevels, dropEnvelope, FLARE_MS, LASER_MS, projectPoint, sphereDrift, springStep, stretchOf, viewAngles, type ViewAngles } from "./dopagakiSpace";
import { SPECTRUM_BANDS } from "./player/spectrum";
import { usePlayer } from "./player/PlayerContext";
import { appHidden, watchAppVisibility } from "./appVisibility";

const LAT = 14;
const LON = 26;
const FRAME_MS = 32; // 約 30 コマ
const IDLE_FRAME_MS = 64; // 音が止まっている間は約 15 コマ
const WAVE_MS = 900;
const LIMIT_OPEN_MS = 1300; // 限界突破で帯が広がり、定位置に戻るまで

// 毎回同じ並びになる乱数（描き直すたびに星が飛ばないように）
function seeded(seed: number) {
  return () => (seed = (seed * 16807) % 2147483647) / 2147483647;
}
const random = seeded(7);
const STARS = Array.from({ length: 200 }, () => ({ x: random(), y: random(), z: 0.25 + random() * 0.75, phase: random() * 6.3 }));
const SHARDS = Array.from({ length: 100 }, () => ({ angle: random() * 6.283, orbit: 1.3 + random() * 0.85, lift: (random() - 0.5) * 0.9, speed: 0.4 + random() * 0.9, color: Math.floor(random() * 3) }));

export function DopagakiGalaxy({ nowOpen }: { nowOpen: boolean }) {
  const active = useDopagakiActive();
  const { intensity } = useDopagaki();
  const { isPlaying, current } = usePlayer();
  useArtworkTint(active, current?.art ?? null); // 標準スキンでは、演出の色をジャケットの色にする
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const driftersRef = useRef<HTMLCanvasElement>(null);
  const state = useRef({ intensity, isPlaying, nowOpen });
  state.current = { intensity, isPlaying, nowOpen };
  const veilRef = useRef<HTMLDivElement>(null);
  const dimRef = useRef<HTMLDivElement>(null);

  // パネルの濃さを、アプリ全体に伝える
  useEffect(() => {
    const app = canvasRef.current?.parentElement;
    if (!active || !app) return;
    app.style.setProperty("--dopa-panel", `${dopaLevels(intensity).panel}%`);
    return () => {
      app.style.removeProperty("--dopa-panel");
    };
  }, [active, intensity]);

  useEffect(() => {
    const element = canvasRef.current;
    const context = element?.getContext("2d");
    if (!active || !element || !context) return;
    const canvas = element;
    const g = context;
    const drifters = driftersRef.current;
    const drifterContext = drifters?.getContext("2d");
    let drifterDrawn = false;
    const levels = new Float32Array(SPECTRUM_BANDS);
    const incoming = new Float32Array(SPECTRUM_BANDS);
    const target: ViewAngles = { yaw: 0, pitch: 0 };
    const view: ViewAngles = { yaw: 0, pitch: 0 };
    const place = { x: 0, y: 0, radius: 0 };
    const across = { value: 0, speed: 0 }; // 球体の位置（ばね）
    const down = { value: 0, speed: 0 };
    const tail = { x: 0, y: 0 }; // 破片の中心（少し遅れてついてくる）
    let side = 1; // 拍で蹴る向き（左右交互）
    let waves: { start: number; strength: number }[] = [];
    let burst = 0;
    let clock = 0;
    const driftersAt = createDrifters();
    let beat = false;
    let kick = 0; // 次に使う拍の強さ
    let drive = 0.5; // 曲のノリ（なめらかに追う）
    let driveTarget = 0.5;
    let pendingDrop = 0; // 届いた盛り上がりの入り（次に描くときに放つ）
    let drop: { start: number; strength: number; pattern: LaserPattern; seed: number; hit: { time: number; x: number; y: number } | null; mini: boolean } | null = null;
    let beats = 0; // 拍の数（限界突破の小さなレーザーを 16 拍ごとに出す）
    let shake = 0; // 背景の揺れ（限界突破）
    let punch = 0; // 入りでぐっと寄せる量（限界突破）
    let drops = 0; // これまでの入りの数（パターンを順番に変える）
    let dragging = false; // 曲などを運んでいる最中（ホワイトアウトを弱める）
    let charge = 0; // 溜めの度合い（なめらかに追う）
    let chargeTarget = 0;
    let flash = 0; // 星雲が明るくなる余韻
    let frame = 0;
    let last = performance.now();
    let limitStarted: number | null = null;
    let limitStage = 0; // 0：ふつう、1：100、2：限界突破

    function glow(x: number, y: number, radius: number, color: string, alpha: number) {
      const gradient = g.createRadialGradient(x, y, 0, x, y, radius);
      gradient.addColorStop(0, color);
      gradient.addColorStop(1, "transparent");
      g.globalAlpha = Math.max(0, Math.min(1, alpha));
      g.fillStyle = gradient;
      g.fillRect(x - radius, y - radius, radius * 2, radius * 2);
    }

    function draw(time: number, dt: number) {
      const box = canvas.getBoundingClientRect();
      const width = box.width;
      const height = box.height;
      if (!width || !height) return;
      const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
      if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);
      }
      const { intensity: value, isPlaying: playing, nowOpen: now } = state.current;
      const power = value / 100;
      const levelsNow = dopaLevels(value);
      // 光の帯が広がって戻る演出は、100 に上げたときと、限界突破に入ったときの、それぞれ 1 回
      const stage = levelsNow.hyper ? 2 : levelsNow.limit ? 1 : 0;
      if (stage !== limitStage) {
        limitStarted = stage ? time : null;
        limitStage = stage;
      }
      const limitAge = limitStarted === null ? 1 : Math.max(0, Math.min(1, (time - limitStarted) / LIMIT_OPEN_MS));
      const opening = Math.sin(Math.PI * limitAge) ** 1.6;

      // 音：急に落ちないよう、下がるときはゆっくり
      const decay = 0.84 ** (dt / FRAME_MS);
      for (let b = 0; b < SPECTRUM_BANDS; b += 1) {
        const next = Math.max(playing ? incoming[b] : 0, levels[b] * decay);
        levels[b] = next < 0.005 ? 0 : next;
      }
      const average = (from: number, to: number) => levels.subarray(from, to).reduce((sum, v) => sum + v, 0) / (to - from);
      const bass = average(0, 6);
      const mid = average(8, 20);
      const high = average(22, SPECTRUM_BANDS);
      // 曲のノリ：ドンシャン系は大きく速く、しんみり系はゆったり控えめに
      drive += (driveTarget - drive) * (1 - Math.exp(-dt / 1500));
      const groove = 0.25 + 0.75 * drive;
      clock += dt * (playing ? (0.4 + power * (0.5 + mid)) * (0.65 + 0.6 * drive) : 0.34);
      const kicked = playing && beat;
      const hit = groove * (0.45 + 0.55 * kick); // この拍の効き（ノリと拍の強さで決まる）
      beat = false;
      kick = 0;
      if (kicked) {
        burst = Math.max(burst, hit);
        waves.push({ start: time, strength: hit });
        beats += 1;
        // 限界突破：盛り上がりの入りでなくても、16 拍ごとに小さなレーザーを出す（ホワイトアウトはしない）
        if (levelsNow.limit && !drop && beats % levelsNow.miniEvery === 0) {
          drop = { start: time, strength: 0.35, pattern: LASER_PATTERNS[drops % LASER_PATTERNS.length], seed: drops * 13.7 + 1, hit: null, mini: true };
          drops += 1;
        }
      }
      burst *= Math.exp(-dt / 220);

      // 盛り上がりの入り：直前に溜めて（球体が縮み、星雲が暗くなり、回転が速まる）、入った瞬間に放つ
      charge += ((playing ? chargeTarget : 0) - charge) * (1 - Math.exp(-dt / 120));
      const released = playing ? pendingDrop : 0;
      pendingDrop = 0;
      if (released > 0) {
        drop = { start: time, strength: released, pattern: LASER_PATTERNS[drops % LASER_PATTERNS.length], seed: drops * 13.7 + 1, hit: null, mini: false };
        drops += 1;
        punch = released;
        flash = released;
        burst = Math.max(burst, 1.4);
        charge = 0;
        waves.push({ start: time, strength: 1.5 });
      }
      flash *= Math.exp(-dt / 1200);
      if (drop && time - drop.start > LASER_MS) drop = null;
      if (playing) clock += dt * charge * 1.5;

      // 向き：マウスの位置へ、なめらかに寄せる
      const ease = 1 - Math.exp(-dt / 180);
      const aim = { yaw: target.yaw * levelsNow.tilt, pitch: target.pitch * levelsNow.tilt };
      view.yaw += (aim.yaw - view.yaw) * ease;
      view.pitch += (aim.pitch - view.pitch) * ease;

      // 球体の場所：再生画面ではジャケットの後ろ、一覧では内容の右下の奥に控えめに
      const art = now ? document.querySelector(".now .now-art")?.getBoundingClientRect() : undefined;
      const main = document.querySelector(".app > .main")?.getBoundingClientRect() ?? box;
      const home = art
        ? { x: art.left - box.left + art.width / 2, y: art.top - box.top + art.height / 2, radius: art.width * 0.82 }
        : { x: main.left - box.left + main.width * 0.7, y: main.top - box.top + main.height * 0.6, radius: Math.min(width, height) * 0.18 };
      const offset = sphereDrift(view, clock, levelsNow.drift, Boolean(art));
      const goal = { x: home.x + offset.x * home.radius, y: home.y + offset.y * home.radius, radius: home.radius };
      const follow = place.radius ? 1 - Math.exp(-dt / 200) : 1;
      if (!place.radius) {
        across.value = tail.x = goal.x;
        down.value = tail.y = goal.y;
      }
      // 拍で左右交互に蹴り、ばねで戻る
      if (kicked) {
        side = -side;
        across.speed += side * goal.radius * 2.2 * levelsNow.drift * hit;
        down.speed -= goal.radius * 1.3 * levelsNow.drift * hit;
      }
      if (released > 0) down.speed -= goal.radius * 3 * levelsNow.drift * released; // 入った瞬間、上へ跳ね上がる
      springStep(across, goal.x, dt);
      springStep(down, goal.y, dt);
      place.x = across.value;
      place.y = down.value;
      tail.x += (place.x - tail.x) * (1 - Math.exp(-dt / 260));
      tail.y += (place.y - tail.y) * (1 - Math.exp(-dt / 260));
      const speed = Math.hypot(across.speed, down.speed) / Math.max(1, goal.radius);
      const stretch = stretchOf(speed) * levelsNow.drift;
      const heading = Math.atan2(down.speed, across.speed);
      const lean = Math.max(-0.5, Math.min(0.5, across.speed / Math.max(1, goal.radius) / 4)); // 進む向きへ体を傾ける
      place.radius += (goal.radius - place.radius) * follow;

      // 色はデザイントークンから読む（テーマを切り替えると、ここも変わる）
      const style = getComputedStyle(canvas);
      const token = (name: string) => style.getPropertyValue(name).trim();
      const palette = [token("--dopa-1"), token("--dopa-2"), token("--dopa-3")];
      const [accent, purple, pink] = palette;
      const dark = document.documentElement.dataset.tone === "dark";
      const theme = document.documentElement.dataset.theme;
      const motif = currentMotif(); // スキンごとの着せ替え（背景のモチーフと破片の形）

      g.setTransform(ratio, 0, 0, ratio, 0, 0);
      g.globalCompositeOperation = "source-over";
      g.clearRect(0, 0, width, height);
      // 限界突破：背景だけを拍で揺らし、入りでぐっと寄せる（ボタンや一覧は動かさないので、押す場所はずれない）
      shake *= Math.exp(-dt / 180);
      punch *= Math.exp(-dt / 320);
      if (levelsNow.limit) {
        if (kicked) shake = Math.max(shake, hit);
        const zoom = 1 + levelsNow.punch * punch;
        g.translate(width / 2 + Math.sin(time * 0.09) * shake * levelsNow.shake, height / 2 + Math.cos(time * 0.113) * shake * levelsNow.shake);
        g.scale(zoom, zoom);
        g.translate(-width / 2, -height / 2);
      }
      g.globalCompositeOperation = dark ? "lighter" : "source-over";

      // 1. 星雲と星（向きに合わせて少しずれて、奥行きを出す）
      const nebula = (dark ? 0.55 : 0.3) * levelsNow.nebula * (1 - 0.3 * charge) * (1 + 0.6 * flash);
      const big = Math.max(width, height);
      const swell = 1 + bass * 0.22 * power;
      glow(width * (0.18 + 0.05 * Math.sin(clock / 7000)) - view.yaw * 30, height * 0.22 - view.pitch * 20, big * 0.42 * swell, purple, nebula * 0.8);
      glow(width * 0.86 - view.yaw * 45, height * (0.3 + 0.07 * Math.sin(clock / 5300)), big * 0.34 * swell, pink, nebula * 0.55);
      glow(width * (0.55 + 0.08 * Math.sin(clock / 6100)), height * 0.95 - view.pitch * 30, big * 0.46 * swell, accent, nebula * 0.7);
      // 限界突破：入りの直後、星が光の筋になって手前へ流れる（ワープ）。どのスキンでも共通
      const warp = levelsNow.limit && drop && !drop.mini ? Math.max(0, 1 - (time - drop.start) / levelsNow.warpMs) ** 2 : 0;
      if (warp > 0.01) {
        g.strokeStyle = dark ? token("--text") : purple;
        for (const star of STARS) {
          const x = ((((star.x + clock * 0.0000045 * star.z - view.yaw * 0.02 * star.z) % 1) + 1) % 1) * width;
          const y = ((((star.y - view.pitch * 0.02 * star.z) % 1) + 1) % 1) * height;
          const reach = warp * (0.12 + 0.4 * star.z);
          g.globalAlpha = Math.min(1, 0.25 + 0.45 * star.z);
          g.lineWidth = star.z * 1.3;
          g.beginPath();
          g.moveTo(x, y);
          g.lineTo(x + (x - width / 2) * reach, y + (y - height / 2) * reach);
          g.stroke();
        }
      } else {
        drawBackdrop(motif, { g, width, height, clock, yaw: view.yaw, pitch: view.pitch, bass, high, power, dark, colors: [accent, purple, pink], ink: token("--text"), seeds: STARS });
      }
      const floating = driftersAt(theme, time, value);
      if (drifters && drifterContext && (floating.length > 0 || drifterDrawn)) {
        // タイルや表の背景の上を横切る。表示がないフレームはこの面を描き直さない。
        if (drifters.width !== canvas.width || drifters.height !== canvas.height) {
          drifters.width = canvas.width;
          drifters.height = canvas.height;
        }
        drifterContext.setTransform(1, 0, 0, 1, 0, 0);
        drifterContext.clearRect(0, 0, drifters.width, drifters.height);
        if (floating.length > 0) {
          drifterContext.save();
          drifterContext.setTransform(ratio, 0, 0, ratio, 0, 0);
          drifterContext.translate(main.left - box.left, main.top - box.top);
          drifterContext.beginPath();
          drifterContext.rect(0, 0, main.width, main.height);
          drifterContext.clip();
          for (const drifter of floating) {
            drawDrifter(drifterContext, drifter, time, main.width, main.height, palette, token("--text"), dark);
          }
          drifterContext.restore();
        }
        drifterDrawn = floating.length > 0;
      }

      // 盛り上がりの入りのレーザー（3D）：発射口は固定で、出し方を入りのたびに変える。球体と一緒に回る（球体より奥に描く）
      const laserAge = drop ? (time - drop.start) / LASER_MS : 1;
      const beam = drop ? dropEnvelope(laserAge) * drop.strength * levelsNow.laser * (dark ? 1 : 0.4) : 0; // ライトでは、文字の邪魔をしないよう淡く
      if (drop && beam > 0.003) {
        const unitPx = place.radius; // 3D の 1 は、球体の半径
        g.lineCap = "round";
        for (const ray of beamsAt(drop.pattern, laserAge, levelsNow.laserBeams, view, drop.seed)) {
          const line = segment(ray);
          if (!line || ray.weight < 0.01) continue;
          const ax = place.x + line.from.x * unitPx;
          const ay = place.y + line.from.y * unitPx;
          const bx = place.x + line.to.x * unitPx;
          const by = place.y + line.to.y * unitPx;
          const color = palette[ray.color];
          glow(ax, ay, 46 * line.from.scale, color, beam * 0.35 * ray.weight); // 発射口のにじみ（もやに当たった光）
          // 奥へ向かう光は遠くほど薄く、こちらへ向かう光は手前ほど太く
          const fade = g.createLinearGradient(ax, ay, bx, by);
          fade.addColorStop(0, color);
          fade.addColorStop(1, line.toward ? color : "transparent");
          g.strokeStyle = fade;
          const thick = Math.min(4, Math.sqrt((line.from.scale + line.to.scale) / 2));
          for (const [lineWidth, alpha] of [[9, 0.14], [1.6, 0.85]]) {
            g.globalAlpha = beam * alpha * ray.weight;
            g.lineWidth = lineWidth * thick;
            g.beginPath();
            g.moveTo(ax, ay);
            g.lineTo(bx, by);
            g.stroke();
          }
        }
        // 目に当たる 1 本：当たった瞬間に、その場所からホワイトアウトを始める（入りごとに 1 回だけ）
        if (!drop.hit && !drop.mini && laserAge >= HIT_AGE) {
          const scan = scanBeam(HIT_AGE, view);
          const line = scan && segment(scan);
          drop.hit = {
            time,
            x: box.left + (line ? place.x + line.to.x * place.radius : width / 2),
            y: box.top + (line ? place.y + line.to.y * place.radius : height / 2),
          };
        }
      }
      // ホワイトアウト（ダークは白からピンク・紫へにじむ光、ライトは色のにじみ）と、直前のブラックアウト。画面の一番手前に重ねる
      const veil = veilRef.current;
      if (veil) {
        const amount = drop?.hit ? veilEnvelope(time - drop.hit.time) * drop.strength * levelsNow.veil * (dragging ? 0.4 : 1) : 0;
        veil.style.opacity = amount > 0.003 ? String(Math.min(levelsNow.veil, amount)) : "0";
        if (drop?.hit) {
          veil.style.setProperty("--veil-x", `${Math.round(Math.max(0, Math.min(window.innerWidth, drop.hit.x)))}px`);
          veil.style.setProperty("--veil-y", `${Math.round(Math.max(0, Math.min(window.innerHeight, drop.hit.y)))}px`);
        }
      }
      const dim = dimRef.current;
      if (dim) dim.style.opacity = charge > 0.01 ? String(charge * levelsNow.blackout * (dark ? 1 : 0.5) * (dragging ? 0.4 : 1)) : "0";

      // 2. 主役：スキンごとに形を変える。標準の球体は低音で歪み、高音でとげが立つ。
      const presence = levelsNow.sphere * (art ? 1 : 0.6);
      const radius = place.radius * (1 + bass * 0.16 * power + burst * 0.09 * power - charge * 0.14 * power);
      const spin = clock / 4200;
      glow(place.x, place.y, radius * 1.9, purple, presence * (0.14 + bass * 0.3 * power) * (dark ? 1 : 0.7));
      const form = themedCenter(theme, clock, bass * power, view);
      const sketch = theme === "forest" || theme === "latte";
      const shapePresence = sketch ? Math.max(presence, 0.74) : presence;
      const points = form ? [] : Array.from({ length: LAT + 1 }, (_, i) => {
        const phi = (Math.PI * i) / LAT;
        const band = levels[Math.min(SPECTRUM_BANDS - 1, Math.floor(((LAT - i) / LAT) * (SPECTRUM_BANDS - 1)))];
        return Array.from({ length: LON }, (_, j) => {
          const theta = (Math.PI * 2 * j) / LON;
          const wobble = Math.sin(phi * 3 + clock / 520) * Math.cos(theta * 4 - clock / 610);
          const spike = (i * 7 + j * 3) % 11 === 0 ? high * 0.6 * Math.sin(phi) : 0;
          const length = radius * (1 + power * (wobble * (0.07 + bass * 0.3 * groove) + band * 0.16 + spike));
          const point = projectPoint(phi, theta + spin, length, { yaw: view.yaw + lean, pitch: view.pitch });
          return { x: place.x + point.x, y: place.y + point.y, depth: point.depth };
        });
      });
      const line = g.createLinearGradient(place.x, place.y + radius, place.x, place.y - radius);
      line.addColorStop(0, accent);
      line.addColorStop(0.5, sketch ? token("--accent") : purple);
      line.addColorStop(1, theme === "forest" && !dark ? purple : pink);
      if (levelsNow.limit) {
        g.save();
        g.translate(place.x, place.y);
        g.scale(radius, radius);
        drawLimitRibbons(g, clock, burst, opening, palette, dark, levelsNow.ribbons);
        g.restore();
      }
      g.strokeStyle = line;
      g.save();
      g.translate(place.x, place.y);
      g.rotate(heading);
      g.scale(1 + stretch, 1 - stretch * 0.6);
      g.rotate(-heading);
      g.translate(-place.x, -place.y);
      const strokeCenter = (front: boolean) => {
        if (form) {
          g.save();
          g.translate(place.x, place.y);
          g.scale(radius, radius);
          g.lineWidth /= radius;
          g.stroke(front ? form.front : form.back);
          g.restore();
          return;
        }
        g.beginPath();
        for (let i = 0; i <= LAT; i += 1) {
          for (let j = 0; j < LON; j += 1) {
            const a = points[i][j];
            for (const b of [points[i][(j + 1) % LON], points[i + 1]?.[j]]) {
              if (!b || (a.depth + b.depth > 0) !== front) continue;
              g.moveTo(a.x, a.y);
              g.lineTo(b.x, b.y);
            }
          }
        }
        g.stroke();
      };
      // 限界突破：遅れてついてくる残像、拍で青とピンクにずれる色（色収差）、入りで左右に分裂して戻る
      if (levelsNow.limit) {
        const ghosts: [number, number, string | CanvasGradient, number][] = [[tail.x - place.x, tail.y - place.y, line, presence * 0.2]];
        const shift = Math.min(1, burst) * levelsNow.chroma;
        if (shift > 0.4) ghosts.push([shift, 0, accent, presence * 0.35 * Math.min(1, burst)], [-shift, 0, pink, presence * 0.35 * Math.min(1, burst)]);
        const split = drop && !drop.mini ? Math.max(0, 1 - (time - drop.start) / 600) : 0;
        if (split > 0) {
          const gap = place.radius * 0.5 * split ** 2;
          ghosts.push([gap, 0, line, 0.4 * split], [-gap, 0, line, 0.4 * split]);
        }
        g.lineWidth = 1.1;
        for (const [dx, dy, stroke, alpha] of ghosts) {
          g.save();
          g.translate(dx, dy);
          g.strokeStyle = stroke;
          g.globalAlpha = alpha;
          strokeCenter(true);
          g.restore();
        }
        g.strokeStyle = line;
      }
      for (const front of [false, true]) {
        g.globalAlpha = shapePresence * (front ? 0.8 : 0.22);
        g.lineWidth = front ? (sketch ? 1.85 : 1.4) : 0.8;
        strokeCenter(front);
      }
      g.restore();

      // 3. 破片：球体の周りを回り、拍で弾けて戻る
      for (let i = 0; i < Math.min(SHARDS.length, levelsNow.shards); i += 1) {
        const shard = SHARDS[i];
        const angle = shard.angle + clock / (5200 / shard.speed) + view.yaw * 0.6;
        const orbit = place.radius * (shard.orbit + burst * 0.75 * power * shard.speed);
        const size = 3 + shard.speed * 5 * (1 + burst);
        g.save();
        g.translate(tail.x + Math.cos(angle) * orbit, tail.y + Math.sin(angle) * orbit * (0.42 + view.pitch * 0.3) + shard.lift * place.radius);
        g.rotate(angle * 3);
        g.globalAlpha = Math.min(1, presence * (0.35 + 0.5 * shard.speed * (0.5 + burst * 0.5)));
        g.fillStyle = palette[shard.color];
        drawShard(g, motif, size, i);
        g.restore();
      }

      // 衝撃波（線なので、画面全体は明滅しない）
      const echoes = levelsNow.echoes;
      waves = waves.filter((wave) => time - wave.start < WAVE_MS + (echoes - 1) * 120);
      for (const { start, strength } of waves) {
        for (let echo = 0; echo < echoes; echo += 1) {
          const progress = (time - start - echo * 120) / WAVE_MS;
          if (progress < 0 || progress >= 1) continue;
          g.globalAlpha = (1 - progress) * levelsNow.wave * strength / (1 + echo * 0.6);
          g.strokeStyle = echo === 0 ? pink : palette[echo - 1];
          g.lineWidth = 2 + (1 - progress) * 4;
          g.beginPath();
          g.arc(place.x, place.y, place.radius * (1.2 + progress * 3.2), 0, Math.PI * 2);
          g.stroke();
        }
      }

      // 限界突破：入りの直後、横の帯がずれる（グリッチ）。背景の絵をずらすだけで、明るさは変えない
      const glitch = levelsNow.limit && drop && !drop.mini ? Math.max(0, 1 - (time - drop.start) / levelsNow.glitchMs) : 0;
      if (glitch > 0) {
        g.save();
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.globalCompositeOperation = "source-over";
        g.globalAlpha = 1;
        const bands = 3 + Math.floor(Math.random() * 4);
        for (let i = 0; i < bands; i += 1) {
          const tall = Math.round((6 + Math.random() * 28) * ratio);
          const top = Math.floor(Math.random() * Math.max(1, canvas.height - tall));
          const shift = Math.round((Math.random() - 0.5) * 90 * glitch * ratio);
          g.drawImage(canvas, 0, top, canvas.width, tall, shift, top, canvas.width, tall);
        }
        g.restore();
      }

      // 盛り上がりの入りの、横に伸びる光（プリズムのように色が分かれたレンズフレア）。
      // 画面全体は光らせず、球体の中心に 1 回だけ。光の軸の延長に、淡い光の玉（ゴースト）が並ぶ
      const flareAge = drop ? (time - drop.start) / FLARE_MS : 1;
      const flare = drop && !drop.mini && flareAge < 1 ? (1 - flareAge) ** 2 * drop.strength * levelsNow.flare : 0;
      if (flare > 0.003) {
        const half = width * 0.48 * (0.7 + 0.3 * flareAge);
        const core = dark ? token("--text") : purple;
        const streak = g.createLinearGradient(place.x - half, place.y, place.x + half, place.y);
        streak.addColorStop(0, "transparent");
        streak.addColorStop(0.3, accent);
        streak.addColorStop(0.5, core);
        streak.addColorStop(0.7, pink);
        streak.addColorStop(1, "transparent");
        g.fillStyle = streak;
        g.globalAlpha = flare * 0.25;
        g.fillRect(place.x - half, place.y - 9, half * 2, 18);
        g.globalAlpha = flare * 0.9;
        g.fillRect(place.x - half, place.y - 1.2, half * 2, 2.4);
        glow(place.x, place.y, place.radius * 0.9, core, flare * 0.5);
        const center = { x: width / 2, y: height / 2 };
        ([[1.5, 0.07, accent], [2.1, 0.13, purple], [2.6, 0.04, pink]] as const).forEach(([along, size, color]) => {
          glow(place.x + (center.x - place.x) * along, place.y + (center.y - place.y) * along, Math.min(width, height) * size, color, flare * 0.4);
        });
      }
      g.globalAlpha = 1;
    }

    function loop(time: number) {
      frame = 0;
      if (appHidden()) return;
      if (time - last >= (state.current.isPlaying ? FRAME_MS : IDLE_FRAME_MS)) {
        const dt = Math.min(80, time - last);
        last = time;
        draw(time, dt);
      }
      frame = window.requestAnimationFrame(loop);
    }
    function syncVisibility() {
      window.cancelAnimationFrame(frame);
      last = performance.now();
      frame = appHidden() ? 0 : window.requestAnimationFrame(loop);
    }

    function point(event: PointerEvent) {
      Object.assign(target, viewAngles(event.clientX, event.clientY, window.innerWidth, window.innerHeight));
    }
    function leave() {
      target.yaw = target.pitch = 0;
    }
    const unsubscribe = subscribeDopaFrames((data) => {
      incoming.set(data.bands);
      if (data.beat) kick = Math.max(kick, data.kick);
      beat ||= data.beat;
      if (data.drive > 0) driveTarget = data.drive;
      if (data.impact > 0) pendingDrop = Math.max(pendingDrop, data.impact);
      chargeTarget = data.charge;
    });
    const resized = new ResizeObserver(() => {
      if (!appHidden()) draw(performance.now(), FRAME_MS);
    });
    resized.observe(canvas);
    const carry = () => {
      dragging = true;
    };
    const put = () => {
      dragging = false;
    };
    window.addEventListener("dragstart", carry);
    window.addEventListener("dragend", put);
    window.addEventListener("drop", put);
    window.addEventListener("pointermove", point, { passive: true });
    document.documentElement.addEventListener("pointerleave", leave);
    window.addEventListener("blur", leave); // 他のアプリを触っている間は向きを正面に戻す
    const stopWatching = watchAppVisibility(syncVisibility);
    syncVisibility();
    return () => {
      window.cancelAnimationFrame(frame);
      unsubscribe();
      resized.disconnect();
      window.removeEventListener("pointermove", point);
      window.removeEventListener("dragstart", carry);
      window.removeEventListener("dragend", put);
      window.removeEventListener("drop", put);
      document.documentElement.removeEventListener("pointerleave", leave);
      window.removeEventListener("blur", leave);
      stopWatching();
    };
  }, [active]);

  return active ? (
    <>
      <canvas ref={canvasRef} className="dopa-space" aria-hidden="true" />
      <canvas ref={driftersRef} className="dopa-drifters" aria-hidden="true" />
      <div ref={dimRef} className="dopa-dim" aria-hidden="true" />
      <div ref={veilRef} className="dopa-veil" aria-hidden="true" />
    </>
  ) : null;
}
