// 背景の主役をスキンごとに描く。座標は中心を原点、半径を 1 として作る。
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
    case "forest":
      // 3 枚の葉が茎から伸び、光る葉脈が扇のように広がる。
      for (let i = -1; i <= 1; i += 1) {
        const angle = i * 0.78 + Math.sin(clock / 1600 + i) * (0.08 + bass * 0.12);
        const length = (i === 0 ? 1.66 : 1.34) * swell;
        const leaf = (t: number, edge = 0): Point => [
          Math.sin(angle) * length * t + Math.cos(angle) * edge,
          0.73 - Math.cos(angle) * length * t + Math.sin(angle) * edge,
        ];
        for (const side of [-1, 1]) {
          trace(front, 32, (t) => leaf(t, side * 0.3 * Math.sin(t * Math.PI) ** 1.35));
          for (let vein = 2; vein <= 7; vein += 1) {
            const stem = vein / 10;
            trace(back, 8, (t) => leaf(stem + 0.14 * t, side * 0.29 * Math.sin((stem + 0.14 * t) * Math.PI) ** 1.35 * t));
          }
        }
        trace(front, 16, (t) => leaf(t));
      }
      break;
    case "latte":
      // カップの輪郭と縁から、細い湯気が編み目を作りながら立ち上がる。
      front.moveTo(-0.79, 0.18);
      front.bezierCurveTo(-0.77, 1.06, 0.73, 1.06, 0.79, 0.18);
      front.moveTo(0.78, 0.27);
      front.bezierCurveTo(1.33, 0.1, 1.31, 0.7, 0.59, 0.63);
      front.moveTo(0.79, 0.18);
      front.ellipse(0, 0.18, 0.79, 0.2, 0, 0, TAU);
      for (let i = 0; i < 6; i += 1) trace(i % 2 === 0 ? front : back, 48, (t) => {
        const drift = Math.sin(t * 7.7 - clock / 900 + i * 0.66 + view.yaw);
        return [(i - 2.5) * 0.105 + drift * (0.11 + t * 0.26) * swell, 0.16 - t * (1.25 + i * 0.055)];
      });
      break;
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
