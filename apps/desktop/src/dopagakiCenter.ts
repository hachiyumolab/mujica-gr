// Orb（オーブ）をスキンごとに描く。座標は中心を原点、半径を 1 として作る。
import type { ViewAngles } from "./dopagakiSpace";

type Point = readonly [number, number];
const TAU = Math.PI * 2;

function trace(path: Path2D, steps: number, pointAt: (t: number) => Point) {
  const [x, y] = pointAt(0);
  path.moveTo(x, y);
  for (let i = 1; i <= steps; i += 1) {
    const [nextX, nextY] = pointAt(i / steps);
    path.lineTo(nextX, nextY);
  }
}

// 標準スキンは元の球体を使う。ほかは、形そのものと揺れの方向を変える。
export function themedCenter(theme: string | undefined, clock: number, bass: number, view: ViewAngles) {
  if (!theme || theme === "standard") return null;
  const front = new Path2D();
  const back = new Path2D();
  const swell = 1 + bass * 0.28;
  switch (theme) {
    case "nebula":
      // 傾いた降着円盤。中心の暗い部分を空けて、渦巻きが奥と手前を横切る。
      for (let i = 0; i < 7; i += 1) {
        const phase = i * TAU / 7 + clock / 3600;
        for (const isFront of [false, true]) trace(isFront ? front : back, 32, (t) => {
          const angle = phase + (t + Number(isFront)) * Math.PI * 0.95;
          const radius = (0.34 + (t + Number(isFront)) * 0.61) * swell;
          return [Math.cos(angle) * radius, Math.sin(angle) * radius * (0.38 + view.pitch * 0.16)];
        });
      }
      front.ellipse(0, 0, 0.28, 0.13, 0, 0, TAU);
      break;
    case "ocean":
      // 寄せ波が高くなり、右側で巻いて崩れる。
      for (let i = 0; i < 9; i += 1) trace(i > 2 ? front : back, 48, (t) => {
        const curl = Math.sin(t * Math.PI) ** 2.6;
        const sway = Math.sin(clock / 1020 + i * 0.4);
        return [(t - 0.5) * 2.65 - curl * (0.43 + i * 0.023) * Math.sin(t * TAU),
          0.54 - i * 0.11 - curl * (0.46 + i * 0.074) * swell + sway * curl * 0.16];
      });
      break;
    case "forest": {
      // 一枚の葉を、横顔の輪郭と茎から立ち上がる筋だけで見せる。
      const sway = 0.47 + view.yaw * 0.12 + Math.sin(clock / 1700) * 0.12;
      const leaf = (t: number, spread: number): Point => {
        const width = Math.max(0, Math.sin(t * Math.PI)) ** 1.1;
        const bend = width * Math.sin(t * 7 + clock / 1050) * (0.06 + bass * 0.09);
        return [
          (t - 0.5) * 2 * sway + width * (spread + bend),
          (0.77 - t * 1.74) * swell + 0.19 * width * spread,
        ];
      };
      trace(front, 14, (t) => leaf(t * 1.06 - 0.06, 0));
      for (const side of [-1, 1]) {
        for (let line = 0; line < 4; line += 1) {
          const spread = side * (0.68 - line * 0.16);
          const from = 0.03 + line * 0.085;
          const to = 0.99 - line * 0.055;
          trace(line % 2 === 0 ? front : back, 13 - line, (t) => leaf(from + (to - from) * t, spread));
        }
        for (let vein = 0; vein < 4; vein += 1) {
          const from = 0.21 + vein * 0.15 + (side > 0 ? 0.035 : 0);
          trace(back, 5, (t) => leaf(from + 0.20 * t, side * (0.7 - vein * 0.06) * t));
        }
      }
      break;
    }
    case "latte": {
      // 円弧の切れ目と粗い折れ線を重ね、器の口、取っ手、立ち上る湯気を残す。
      const tilt = Math.max(0.12, 0.23 + view.pitch * 0.08);
      const rim = -0.25;
      const phase = clock / 1450;
      for (let ring = 0; ring < 7; ring += 1) {
        const depth = ring / 6;
        const radius = (0.87 - 0.30 * depth ** 1.6) * swell;
        const centerY = rim + depth * 0.82;
        for (const near of [false, true]) {
          const seam = 0.23 * Math.sin(ring * 2.3) + view.yaw * 0.15;
          trace(near ? front : back, 13, (t) => {
            const angle = seam + (near ? 0 : Math.PI) + t * (Math.PI - 0.14 - 0.20 * depth);
            const r = radius * (1 + Math.sin(angle * 3 + phase + ring * 0.6) * (0.018 + bass * 0.05));
            return [Math.cos(angle) * r, centerY + Math.sin(angle) * r * (tilt - 0.11 * depth)];
          });
        }
      }
      // 取っ手も輪郭を閉じず、器から伸びる二本の線で描く。
      for (let line = 0; line < 2; line += 1) {
        trace(line === 0 ? front : back, 11, (t) => {
          const angle = (-0.57 + t * 1.22) * Math.PI;
          return [swell * (0.77 + Math.cos(angle) * (0.51 - line * 0.15)), 0.14 + Math.sin(angle) * (0.28 - line * 0.08)];
        });
      }
      for (let line = 0; line < 4; line += 1) {
        const offset = (line - 1.5) * 0.26;
        trace(line % 2 ? back : front, 11, (t) => {
          const drift = Math.sin(t * 5.8 - phase + line * 0.95 + view.yaw) * (0.06 + t * 0.25);
          return [offset + drift, rim - 0.17 - t * (0.66 + line * 0.10)];
        });
      }
      break;
    }
    case "terminal": {
      // 回転する立方体。辺と面の分割線を別の濃さで描く。
      const yaw = clock / 3400 + view.yaw + 0.65;
      const pitch = 0.48 + view.pitch * 0.45 + Math.sin(clock / 2600) * 0.18;
      const project = (x: number, y: number, z: number): Point => {
        const across = x * Math.cos(yaw) + z * Math.sin(yaw);
        const depth = z * Math.cos(yaw) - x * Math.sin(yaw);
        return [across * swell * 0.63, (y * Math.cos(pitch) + depth * Math.sin(pitch)) * swell * 0.63];
      };
      for (const a of [-1, -0.5, 0, 0.5, 1]) {
        const path = Math.abs(a) === 1 ? front : back;
        for (const b of [-1, 1]) {
          trace(path, 1, (t) => project(2 * t - 1, a, b));
          trace(path, 1, (t) => project(b, 2 * t - 1, a));
          trace(path, 1, (t) => project(a, b, 2 * t - 1));
        }
      }
      break;
    }
    default:
      return null;
  }
  return { front, back };
}

// 限界突破の光帯は立体の周りを連続して流れる。拍では帯が広がり、全面を点滅させない。
export function drawLimitRibbons(
  g: CanvasRenderingContext2D, clock: number, kick: number, opening: number,
  colors: readonly string[], dark: boolean, count = 4, // count：光の帯の数（限界突破でさらに増やす）
) {
  for (let i = 0; i < count; i += 1) {
    const angle = clock / (3200 + 520 * i) * (i % 2 ? -1 : 1) + i * 1.71;
    const radius = 1.22 + i * 0.2 + opening * (0.68 + i * 0.17) + Math.min(1, kick) * 0.33;
    const tint = colors[i % colors.length];
    g.save();
    g.rotate(angle);
    const ribbon = new Path2D();
    trace(ribbon, 66, (t) => {
      const phase = (t - 0.5) * TAU * 0.84;
      const bend = 1 + 0.09 * Math.cos(phase * 3 + angle);
      return [Math.cos(phase) * radius * bend, Math.sin(phase) * radius * (0.36 + i * 0.07) * bend];
    });
    const fade = g.createLinearGradient(-radius, -radius * 0.4, radius, radius * 0.4);
    fade.addColorStop(0, "transparent");
    fade.addColorStop(0.36, tint);
    fade.addColorStop(0.62, colors[(i + 1) % colors.length]);
    fade.addColorStop(1, "transparent");
    g.strokeStyle = fade;
    g.globalAlpha = (dark ? 0.19 : 0.11) + opening * 0.13;
    g.lineWidth = 0.085 + i * 0.008;
    g.stroke(ribbon);
    g.globalAlpha = (dark ? 0.66 : 0.49) + opening * 0.17;
    g.lineWidth = 0.014 + i * 0.003;
    g.stroke(ribbon);
    g.restore();
  }
}
