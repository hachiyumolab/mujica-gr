// ドパガキモードの宇宙：アプリの一番奥に、星・星雲・音で歪む線の球体・破片を描き、手前のパネルを半透明にする。
// 球体はマウスの位置に合わせて向きを変える。音は Dopagaki.tsx の描画ループから受け取る（再生の経路には触らない）。
// 一時停止中は静止し、マウスで向きが変わるときだけ描き直す。窓が背面のときは描かない。
import { useEffect, useRef } from "react";
import { useDopagaki, useDopagakiActive } from "./Dopagaki";
import { subscribeDopaFrames } from "./dopagakiBus";
import { intensityRatio, panelOpacity, projectPoint, viewAngles, type ViewAngles } from "./dopagakiSpace";
import { SPECTRUM_BANDS } from "./player/spectrum";
import { usePlayer } from "./player/PlayerContext";

const LAT = 14;
const LON = 26;
const FRAME_MS = 32; // 約 30 コマ
const WAVE_MS = 900;

// 毎回同じ並びになる乱数（描き直すたびに星が飛ばないように）
function seeded(seed: number) {
  return () => (seed = (seed * 16807) % 2147483647) / 2147483647;
}
const random = seeded(7);
const STARS = Array.from({ length: 200 }, () => ({ x: random(), y: random(), z: 0.25 + random() * 0.75, phase: random() * 6.3 }));
const SHARDS = Array.from({ length: 64 }, () => ({ angle: random() * 6.283, orbit: 1.3 + random() * 0.85, lift: (random() - 0.5) * 0.9, speed: 0.4 + random() * 0.9, color: Math.floor(random() * 3) }));

export function DopagakiGalaxy({ nowOpen }: { nowOpen: boolean }) {
  const active = useDopagakiActive();
  const { intensity } = useDopagaki();
  const { isPlaying } = usePlayer();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const state = useRef({ intensity, isPlaying, nowOpen });
  state.current = { intensity, isPlaying, nowOpen };
  const wake = useRef<() => void>(() => {});

  // パネルの濃さを、アプリ全体に伝える
  useEffect(() => {
    const app = canvasRef.current?.parentElement;
    if (!active || !app) return;
    app.style.setProperty("--dopa-panel", `${panelOpacity(intensity)}%`);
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
    const levels = new Float32Array(SPECTRUM_BANDS);
    const incoming = new Float32Array(SPECTRUM_BANDS);
    const target: ViewAngles = { yaw: 0, pitch: 0 };
    const view: ViewAngles = { yaw: 0, pitch: 0 };
    const place = { x: 0, y: 0, radius: 0 };
    let waves: number[] = [];
    let burst = 0;
    let clock = 0;
    let beat = false;
    let frame = 0;
    let last = performance.now();
    let settling = true;

    const visible = () => !document.hidden && document.hasFocus();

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
      const extra = intensityRatio(value);

      // 音：急に落ちないよう、下がるときはゆっくり
      let moved = 0;
      for (let b = 0; b < SPECTRUM_BANDS; b += 1) {
        const next = Math.max(playing ? incoming[b] : 0, levels[b] * 0.84);
        levels[b] = next < 0.005 ? 0 : next;
        moved += levels[b];
      }
      const average = (from: number, to: number) => levels.subarray(from, to).reduce((sum, v) => sum + v, 0) / (to - from);
      const bass = average(0, 6);
      const mid = average(8, 20);
      const high = average(22, SPECTRUM_BANDS);
      if (playing) clock += dt * (0.4 + power * (0.5 + mid));
      if (beat) {
        beat = false;
        burst = 1;
        if (value >= 70) waves.push(time);
      }
      burst *= Math.exp(-dt / 220);

      // 向き：マウスの位置へ、なめらかに寄せる
      const ease = 1 - Math.exp(-dt / 180);
      view.yaw += (target.yaw - view.yaw) * ease;
      view.pitch += (target.pitch - view.pitch) * ease;

      // 球体の場所：再生画面ではジャケットの後ろ、一覧では内容の右下の奥に控えめに
      const art = now ? document.querySelector(".now .now-art")?.getBoundingClientRect() : undefined;
      const main = document.querySelector(".app > .main")?.getBoundingClientRect() ?? box;
      const goal = art
        ? { x: art.left - box.left + art.width / 2, y: art.top - box.top + art.height / 2, radius: art.width * 0.82 }
        : { x: main.left - box.left + main.width * 0.76, y: main.top - box.top + main.height * 0.66, radius: Math.min(width, height) * 0.18 };
      const follow = place.radius ? 1 - Math.exp(-dt / 200) : 1;
      place.x += (goal.x - place.x) * follow;
      place.y += (goal.y - place.y) * follow;
      place.radius += (goal.radius - place.radius) * follow;
      settling =
        moved > 0 || waves.length > 0 || burst > 0.01 ||
        Math.abs(target.yaw - view.yaw) + Math.abs(target.pitch - view.pitch) > 0.003 ||
        Math.abs(goal.x - place.x) + Math.abs(goal.y - place.y) + Math.abs(goal.radius - place.radius) > 0.5;

      // 色はデザイントークンから読む（テーマを切り替えると、ここも変わる）
      const style = getComputedStyle(canvas);
      const token = (name: string) => style.getPropertyValue(name).trim();
      const palette = [token("--accent"), token("--brand-purple"), token("--brand-pink")];
      const [accent, purple, pink] = palette;
      const dark = document.documentElement.dataset.tone === "dark";

      g.setTransform(ratio, 0, 0, ratio, 0, 0);
      g.globalCompositeOperation = "source-over";
      g.clearRect(0, 0, width, height);
      g.globalCompositeOperation = dark ? "lighter" : "source-over";

      // 1. 星雲と星（向きに合わせて少しずれて、奥行きを出す）
      const nebula = (dark ? 0.55 : 0.3) * (0.6 + extra * 0.4);
      const big = Math.max(width, height);
      const swell = 1 + bass * 0.22 * power;
      glow(width * (0.18 + 0.05 * Math.sin(clock / 7000)) - view.yaw * 30, height * 0.22 - view.pitch * 20, big * 0.42 * swell, purple, nebula * 0.8);
      glow(width * 0.86 - view.yaw * 45, height * (0.3 + 0.07 * Math.sin(clock / 5300)), big * 0.34 * swell, pink, nebula * 0.55);
      glow(width * (0.55 + 0.08 * Math.sin(clock / 6100)), height * 0.95 - view.pitch * 30, big * 0.46 * swell, accent, nebula * 0.7);
      g.fillStyle = dark ? token("--text") : purple;
      for (const star of STARS) {
        const x = (((star.x + clock * 0.0000045 * star.z - view.yaw * 0.02 * star.z) % 1) + 1) % 1;
        const y = (((star.y - view.pitch * 0.02 * star.z) % 1) + 1) % 1;
        g.globalAlpha = Math.min(1, (0.25 + 0.45 * star.z) * (0.75 + 0.25 * Math.sin(clock / 900 + star.phase) * (1 + high)));
        g.beginPath();
        g.arc(x * width, y * height, star.z * (0.9 + high * power * 0.9), 0, Math.PI * 2);
        g.fill();
      }

      // 2. 主役：線の球体。低音で歪み、高音でとげが立つ
      const presence = (0.55 + 0.45 * extra) * (art ? 1 : 0.6);
      const radius = place.radius * (1 + bass * 0.16 * power);
      const spin = clock / 4200;
      glow(place.x, place.y, radius * 1.9, purple, presence * (0.14 + bass * 0.3 * power) * (dark ? 1 : 0.7));
      const points = Array.from({ length: LAT + 1 }, (_, i) => {
        const phi = (Math.PI * i) / LAT;
        const band = levels[Math.min(SPECTRUM_BANDS - 1, Math.floor(((LAT - i) / LAT) * (SPECTRUM_BANDS - 1)))];
        return Array.from({ length: LON }, (_, j) => {
          const theta = (Math.PI * 2 * j) / LON;
          const wobble = Math.sin(phi * 3 + clock / 520) * Math.cos(theta * 4 - clock / 610);
          const spike = (i * 7 + j * 3) % 11 === 0 ? high * 0.6 * Math.sin(phi) : 0;
          const length = radius * (1 + power * (wobble * (0.07 + bass * 0.3) + band * 0.16 + spike));
          const point = projectPoint(phi, theta + spin, length, view);
          return { x: place.x + point.x, y: place.y + point.y, depth: point.depth };
        });
      });
      const line = g.createLinearGradient(place.x, place.y + radius, place.x, place.y - radius);
      line.addColorStop(0, accent);
      line.addColorStop(0.5, purple);
      line.addColorStop(1, pink);
      g.strokeStyle = line;
      for (const front of [false, true]) {
        g.globalAlpha = presence * (front ? 0.8 : 0.22);
        g.lineWidth = front ? 1.4 : 0.8;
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
      }

      // 3. 破片：球体の周りを回り、拍で弾けて戻る
      const shards = Math.round(SHARDS.length * Math.max(0, (power - 0.4) / 0.6));
      for (let i = 0; i < shards; i += 1) {
        const shard = SHARDS[i];
        const angle = shard.angle + clock / (5200 / shard.speed) + view.yaw * 0.6;
        const orbit = place.radius * (shard.orbit + burst * 0.75 * power * shard.speed);
        const size = 3 + shard.speed * 5 * (1 + burst);
        g.save();
        g.translate(place.x + Math.cos(angle) * orbit, place.y + Math.sin(angle) * orbit * (0.42 + view.pitch * 0.3) + shard.lift * place.radius);
        g.rotate(angle * 3);
        g.globalAlpha = Math.min(1, presence * (0.35 + 0.5 * shard.speed * (0.5 + burst * 0.5)));
        g.fillStyle = palette[shard.color];
        g.beginPath();
        g.moveTo(0, -size);
        g.lineTo(size * 0.45, 0);
        g.lineTo(0, size);
        g.lineTo(-size * 0.45, 0);
        g.fill();
        g.restore();
      }

      // 衝撃波（強いときだけ。線なので、画面全体は明滅しない）
      waves = waves.filter((start) => time - start < WAVE_MS);
      for (const start of waves) {
        const progress = (time - start) / WAVE_MS;
        g.globalAlpha = (1 - progress) * 0.45 * power;
        g.strokeStyle = pink;
        g.lineWidth = 2 + (1 - progress) * 4;
        g.beginPath();
        g.arc(place.x, place.y, place.radius * (1.2 + progress * 3.2), 0, Math.PI * 2);
        g.stroke();
      }
      g.globalAlpha = 1;
    }

    function loop(time: number) {
      frame = 0;
      if (!visible()) return;
      if (time - last >= FRAME_MS) {
        const dt = Math.min(80, time - last);
        last = time;
        draw(time, dt);
        if (!state.current.isPlaying && !settling) return; // 静止したら、描くのをやめる
      }
      frame = window.requestAnimationFrame(loop);
    }
    function start() {
      settling = true;
      if (!frame && visible()) frame = window.requestAnimationFrame(loop);
    }
    wake.current = start;

    function point(event: PointerEvent) {
      Object.assign(target, viewAngles(event.clientX, event.clientY, window.innerWidth, window.innerHeight));
      start();
    }
    function leave() {
      target.yaw = target.pitch = 0;
      start();
    }
    const unsubscribe = subscribeDopaFrames((data) => {
      incoming.set(data.bands);
      beat ||= data.beat;
    });
    const resized = new ResizeObserver(() => {
      draw(performance.now(), FRAME_MS); // サイズを変えると canvas は消えるので、すぐ描き直す
      start();
    });
    resized.observe(canvas);
    const themed = new MutationObserver(start);
    themed.observe(document.documentElement, { attributes: true });
    window.addEventListener("pointermove", point, { passive: true });
    document.documentElement.addEventListener("pointerleave", leave);
    window.addEventListener("focus", start);
    document.addEventListener("visibilitychange", start);
    start();
    return () => {
      wake.current = () => {};
      window.cancelAnimationFrame(frame);
      unsubscribe();
      resized.disconnect();
      themed.disconnect();
      window.removeEventListener("pointermove", point);
      document.documentElement.removeEventListener("pointerleave", leave);
      window.removeEventListener("focus", start);
      document.removeEventListener("visibilitychange", start);
    };
  }, [active]);

  // 再生の開始・一時停止、再生画面の開閉、強さの変更で描き直す
  useEffect(() => {
    wake.current();
  }, [isPlaying, nowOpen, intensity]);

  return active ? <canvas ref={canvasRef} className="dopa-space" aria-hidden="true" /> : null;
}
