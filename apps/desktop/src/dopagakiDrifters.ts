// ドリフター：拍とは別の時計で、スキンごとにふわっと現れて、漂って、消えるもの（魚・鳥・音符など）。
// 曲や再生の有無とは関係なく、いつも出る。数と間隔は、ドパガキの強さのゲージに合わせて増える。
import { MAX_DOPAGAKI_INTENSITY, intensityRatio } from "./dopagakiSpace";

export type DrifterKind = "fish" | "bird" | "leaf" | "rocket" | "meteor" | "quarter" | "eighth" | "beamed" | "clef";
export type Drifter = {
  kind: DrifterKind;
  start: number;
  duration: number;
  x: number;
  y: number;
  direction: number;
  size: number;
  tint: number; // パレットの何番目の色で描くか（0〜2）
};

const KINDS = {
  standard: ["quarter", "eighth", "beamed", "clef"], // 音符：四分音符・八分音符・二連の八分音符・ト音記号
  ocean: ["fish"],
  forest: ["bird", "leaf"],
  nebula: ["rocket", "meteor"],
} as const;
const DURATION: Record<DrifterKind, number> = {
  fish: 5200, bird: 3600, leaf: 4800, rocket: 4000, meteor: 1700,
  quarter: 4600, eighth: 4600, beamed: 4800, clef: 5200,
};
const NOTES: readonly DrifterKind[] = ["quarter", "eighth", "beamed", "clef"];
const DEFAULT_INTENSITY = 65; // ドパガキの強さの初期値

// ゲージに合わせた出方。強いほど、同時に出る数が増え、次が出るまでの間が短くなる。
// 35 で 1 つずつ約 2.6 秒おき、100 で 4 つまで約 0.65 秒おき、限界突破で 6 つまで約 0.4 秒おき。
export function drifterPace(intensity: number) {
  if (intensity > MAX_DOPAGAKI_INTENSITY) return { max: 6, gap: 400 };
  const ratio = intensityRatio(intensity);
  return { max: Math.round(1 + ratio * 3), gap: 2600 - (2600 - 650) * ratio };
}

export function createDrifters(random = Math.random) {
  let currentTheme: string | undefined;
  let nextAt = 0;
  let nextKind = 0;
  let scenes: Drifter[] = [];

  return (theme: string | undefined, time: number, intensity: number = DEFAULT_INTENSITY): readonly Drifter[] => {
    if (theme !== currentTheme) {
      currentTheme = theme;
      scenes = [];
      nextKind = 0;
      nextAt = time + 650 + random() * 650;
    }
    if (theme !== "standard" && theme !== "ocean" && theme !== "forest" && theme !== "nebula") return [];
    const choices = KINDS[theme];
    scenes = scenes.filter((scene) => time < scene.start + scene.duration);
    const { max, gap } = drifterPace(intensity);
    if (scenes.length < max && time >= nextAt) {
      // まず魚・鳥・ロケット・四分音符を出し、その後は種類を順番に回す。軌道と間隔は毎回変える。
      const kind = choices[nextKind];
      nextKind = (nextKind + 1) % choices.length;
      scenes.push({
        kind, start: time, duration: DURATION[kind] * (0.88 + random() * 0.24),
        direction: random() < 0.5 ? -1 : 1,
        x: 0.2 + random() * 0.6, y: random(), size: 27 + random() * 10, tint: Math.floor(random() * 3),
      });
      nextAt = time + gap * (0.6 + random() * 0.8);
    }
    return scenes;
  };
}

// 音符：下からふわっと昇りながら左右に揺れ、透けて消える。色はパレット（標準ではジャケットの色）から選ぶ。
function drawNote(
  g: CanvasRenderingContext2D, scene: Drifter, progress: number, fade: number,
  width: number, height: number, size: number, color: string, dark: boolean,
) {
  const sway = Math.sin(progress * Math.PI * 2 + scene.y * 6.28);
  const x = scene.x * width + sway * width * 0.03;
  const y = height * (0.62 + scene.y * 0.3 - progress * 0.44);
  g.save();
  g.globalAlpha = fade * (dark ? 0.9 : 0.8);
  g.fillStyle = color;
  g.strokeStyle = color;
  if (dark) { g.shadowColor = color; g.shadowBlur = size * 0.6; } // 暗い背景では、ほんのり光らせる
  g.translate(x, y);
  g.rotate(sway * 0.2);
  const unit = scene.kind === "clef" ? size * 0.98 : size;
  g.scale(unit, unit);

  const head = (cx: number, cy: number) => {
    g.beginPath();
    g.ellipse(cx, cy, 0.34, 0.24, -0.4, 0, Math.PI * 2);
    g.fill();
  };
  const stem = (cx: number, top: number, bottom: number) => g.fillRect(cx - 0.04, top, 0.08, bottom - top);
  switch (scene.kind) {
    case "quarter":
      head(0, 0.62);
      stem(0.29, -0.95, 0.58);
      break;
    case "eighth":
      head(0, 0.62);
      stem(0.29, -0.95, 0.58);
      g.beginPath(); // 旗
      g.moveTo(0.33, -0.95);
      g.bezierCurveTo(0.4, -0.5, 0.88, -0.42, 0.72, 0.12);
      g.bezierCurveTo(0.76, -0.34, 0.5, -0.52, 0.33, -0.56);
      g.closePath();
      g.fill();
      break;
    case "beamed": {
      head(-0.45, 0.62);
      head(0.45, 0.46);
      stem(-0.16, -0.9, 0.58);
      stem(0.74, -1.06, 0.42);
      g.beginPath(); // 2 本の符頭をつなぐ連桁
      g.moveTo(-0.2, -0.9);
      g.lineTo(0.78, -1.06);
      g.lineTo(0.78, -0.8);
      g.lineTo(-0.2, -0.64);
      g.closePath();
      g.fill();
      break;
    }
    case "clef": {
      // ト音記号：下の小さな鉤から縦に上り、上で折り返して、中ほどで大きな渦を巻く
      g.lineWidth = 0.1;
      g.lineCap = "round";
      g.lineJoin = "round";
      g.beginPath();
      g.moveTo(-0.3, 0.86);
      g.quadraticCurveTo(-0.08, 1.2, 0.12, 0.92);
      g.bezierCurveTo(0.22, 0.6, 0.02, -0.15, -0.06, -0.7);
      g.bezierCurveTo(-0.12, -1.2, 0.18, -1.34, 0.28, -1.0);
      g.bezierCurveTo(0.36, -0.62, -0.38, -0.3, -0.46, 0.18);
      g.bezierCurveTo(-0.52, 0.66, 0.36, 0.72, 0.46, 0.28);
      g.bezierCurveTo(0.52, -0.14, -0.1, -0.34, -0.22, 0.04);
      g.bezierCurveTo(-0.3, 0.3, 0.08, 0.5, 0.16, 0.2);
      g.stroke();
      g.beginPath(); // 鉤の先の丸
      g.arc(-0.3, 0.86, 0.07, 0, Math.PI * 2);
      g.fill();
      break;
    }
  }
  g.restore();
}

export function drawDrifter(
  g: CanvasRenderingContext2D, scene: Drifter, time: number, width: number, height: number,
  colors: readonly string[], ink: string, dark: boolean,
) {
  const progress = Math.max(0, Math.min(1, (time - scene.start) / scene.duration));
  const edge = Math.min(1, progress / 0.22, (1 - progress) / 0.27);
  const fade = edge * edge * (3 - 2 * edge);
  const step = progress - 0.5;
  const swimming = scene.kind === "fish";
  const falling = scene.kind === "leaf";
  const meteor = scene.kind === "meteor";
  const x = scene.x * width + step * width * (swimming || falling ? 0.22 : 0.34) * scene.direction;
  const y = swimming
    ? height * (0.37 + scene.y * 0.27) + Math.sin(progress * Math.PI * 2) * 9
    : height * (0.28 + scene.y * 0.30) + step * height * (falling ? 0.37 : meteor ? 0.30 : -0.19);
  const size = scene.size * Math.max(0.62, Math.min(1, width / 640));

  if (NOTES.includes(scene.kind)) {
    drawNote(g, scene, progress, fade, width, height, size, colors[scene.tint] ?? colors[0], dark);
    return;
  }

  g.save();
  g.globalAlpha = fade * (dark ? 0.92 : 0.84);
  g.fillStyle = colors[0];
  g.strokeStyle = ink;
  g.lineWidth = 0.034;
  g.lineCap = "round";
  g.translate(x, y);
  g.scale(size * scene.direction, size);

  g.beginPath();
  switch (scene.kind) {
    case "fish": {
      const tail = 0.28 + 0.12 * Math.sin(progress * Math.PI * 12);
      g.moveTo(0.85, 0);
      g.bezierCurveTo(0.45, -0.46, -0.26, -0.42, -0.58, 0);
      g.lineTo(-1.05, -tail);
      g.quadraticCurveTo(-1.0, 0, -1.05, tail);
      g.lineTo(-0.58, 0);
      g.bezierCurveTo(-0.25, 0.39, 0.55, 0.35, 0.85, 0);
      g.closePath();
      g.fill();
      g.stroke();
      g.beginPath();
      g.moveTo(-0.24, -0.29);
      g.quadraticCurveTo(0.04, -0.62, 0.28, -0.3);
      g.quadraticCurveTo(-0.02, -0.32, -0.24, -0.29);
      g.fill();
      g.stroke();
      g.fillStyle = colors[2];
      g.beginPath();
      g.arc(0.51, -0.07, 0.057, 0, Math.PI * 2);
      g.fill();
      break;
    }
    case "leaf":
      g.rotate(progress * 7);
      g.moveTo(-0.65, 0);
      g.quadraticCurveTo(-0.32, -0.45, 0.67, -0.16);
      g.quadraticCurveTo(0.25, 0.5, -0.65, 0);
      g.fill();
      break;
    case "bird": {
      const flap = Math.sin(progress * Math.PI * 11) * 0.52;
      g.moveTo(-0.88, 0.19); // 尾羽
      g.quadraticCurveTo(-0.46, -0.03, -0.23, -0.02);
      g.quadraticCurveTo(-0.38, -0.31 - flap, -0.67, -0.52 - flap);
      g.quadraticCurveTo(-0.14, -0.43 - flap, 0.22, -0.10);
      g.quadraticCurveTo(0.43, -0.29, 0.61, -0.15);
      g.lineTo(0.82, -0.06); // くちばし
      g.lineTo(0.57, -0.02);
      g.quadraticCurveTo(0.3, 0.24, -0.31, 0.16);
      g.closePath();
      g.fill();
      g.stroke();
      break;
    }
    case "meteor":
    case "rocket": {
      const angle = Math.atan2(height * (meteor ? 0.31 : -0.16), width * 0.34);
      g.rotate(angle);
      const tail = meteor ? 3.4 : 1.9;
      const glow = g.createLinearGradient(-tail, 0, 0, 0);
      glow.addColorStop(0, "transparent");
      glow.addColorStop(1, colors[2]);
      g.strokeStyle = glow;
      g.lineWidth = meteor ? 0.055 : 0.13;
      g.moveTo(-tail, 0);
      g.lineTo(0, 0);
      g.stroke();
      g.beginPath();
      if (meteor) {
        g.arc(0, 0, 0.105, 0, Math.PI * 2);
      } else {
        g.moveTo(0.88, 0);
        g.quadraticCurveTo(0.36, -0.43, -0.35, -0.22);
        g.lineTo(-0.65, -0.42);
        g.lineTo(-0.52, 0);
        g.lineTo(-0.65, 0.42);
        g.lineTo(-0.35, 0.22);
        g.quadraticCurveTo(0.36, 0.43, 0.88, 0);
      }
      g.fill();
      if (!meteor) {
        g.strokeStyle = ink;
        g.lineWidth = 0.036;
        g.stroke();
        g.fillStyle = colors[2];
        g.beginPath();
        g.arc(0.3, 0, 0.095, 0, Math.PI * 2);
        g.fill();
      }
    }
  }
  g.restore();
}
