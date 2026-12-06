// ドリフター：拍とは別の時計で、スキンごとにふわっと現れて、漂って、消えるもの（魚・鳥・音符など）。
// 曲や再生の有無とは関係なく、いつも出る。数と間隔は、ドパガキの強さのゲージに合わせて増える。
import { MAX_DOPAGAKI_INTENSITY, intensityRatio } from "./dopagakiSpace";

export type DrifterKind = "fish" | "bird" | "leaf" | "rocket" | "ufo" | "meteor" | "quarter" | "eighth" | "beamed" | "clef";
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
  nebula: ["rocket", "meteor", "ufo", "meteor"], // ロケットは UFO と半分ずつ。流れ星は、これまでどおりの頻度
} as const;
const DURATION: Record<DrifterKind, number> = {
  fish: 5200, bird: 3600, leaf: 4800, rocket: 4000, ufo: 5200, meteor: 1700,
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

// ロケットと流れ星の進む向き（進み 1 あたりの、幅・高さに対する動き）。ロケットは、この向きにまっすぐ飛ぶだけ（曲がらない・揺れない）。
// 位置の計算と、機首・尾の向きの両方に同じ値を使うので、向きがずれない
const TRAVEL = { rocket: { x: 0.34, y: -0.19 }, meteor: { x: 0.34, y: 0.3 } } as const;

// UFO の傾き（揺れに合わせて、ほんの少し）
const tilt = (hover: number) => hover * 0.1;

// ロケット：尖った胴・斜めの翼・丸い窓・後ろの炎。胴は文字色（暗い背景では白、明るい背景では黒）、色は 1 色だけ（翼と先端）。
// 魚に見えないよう、後ろに尾びれの形を置かない（後ろは、ゆらめく炎と、細い航跡）
function drawRocket(
  g: CanvasRenderingContext2D, scene: Drifter, time: number, width: number, height: number, colors: readonly string[], ink: string,
) {
  g.rotate(Math.atan2(TRAVEL.rocket.y * height, TRAVEL.rocket.x * width));
  const accent = colors[scene.tint] ?? colors[0];
  // 航跡
  const wake = g.createLinearGradient(-3, 0, -0.6, 0);
  wake.addColorStop(0, "transparent");
  wake.addColorStop(1, accent);
  g.strokeStyle = wake;
  g.lineWidth = 0.05;
  g.beginPath();
  g.moveTo(-3, 0);
  g.lineTo(-0.6, 0);
  g.stroke();
  // 炎（ゆらめく）
  const flicker = 0.78 + 0.22 * Math.sin(time / 55 + scene.start);
  const flame = g.createLinearGradient(-0.5, 0, -1.25 * flicker - 0.2, 0);
  flame.addColorStop(0, colors[2]);
  flame.addColorStop(1, "transparent");
  g.fillStyle = flame;
  g.beginPath();
  g.moveTo(-0.5, -0.17);
  g.quadraticCurveTo(-0.95 * flicker, -0.1, -1.3 * flicker - 0.2, 0);
  g.quadraticCurveTo(-0.95 * flicker, 0.1, -0.5, 0.17);
  g.closePath();
  g.fill();
  // 翼（斜めに張り出す）
  g.fillStyle = accent;
  for (const side of [-1, 1]) {
    g.beginPath();
    g.moveTo(-0.08, side * 0.26);
    g.lineTo(-0.66, side * 0.66);
    g.lineTo(-0.58, side * 0.26);
    g.closePath();
    g.fill();
  }
  // 胴
  g.fillStyle = ink;
  g.beginPath();
  g.moveTo(1.05, 0);
  g.bezierCurveTo(0.78, -0.2, 0.52, -0.29, 0.14, -0.29);
  g.lineTo(-0.58, -0.29);
  g.lineTo(-0.58, 0.29);
  g.lineTo(0.14, 0.29);
  g.bezierCurveTo(0.52, 0.29, 0.78, 0.2, 1.05, 0);
  g.closePath();
  g.fill();
  // 先端
  g.fillStyle = accent;
  g.beginPath();
  g.moveTo(1.05, 0);
  g.bezierCurveTo(0.9, -0.12, 0.74, -0.2, 0.62, -0.23);
  g.lineTo(0.62, 0.23);
  g.bezierCurveTo(0.74, 0.2, 0.9, 0.12, 1.05, 0);
  g.closePath();
  g.fill();
  // 窓
  g.fillStyle = accent;
  g.beginPath();
  g.arc(0.2, 0, 0.12, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = ink;
  g.lineWidth = 0.035;
  g.stroke();
}

// UFO：丸い天蓋・平たい本体・点滅するライト。ときどき、下へ光の筋を出す
function drawUfo(
  g: CanvasRenderingContext2D, scene: Drifter, progress: number, time: number, colors: readonly string[], ink: string, lean: number,
) {
  const accent = colors[scene.tint] ?? colors[0];
  g.rotate(lean);
  // 光の筋（進みの中ほどで、ふわっと）
  const beam = Math.max(0, Math.sin(progress * Math.PI * 3 - 0.6)) ** 2 * 0.3;
  if (beam > 0.01) {
    const light = g.createLinearGradient(0, 0.2, 0, 2.3);
    light.addColorStop(0, accent);
    light.addColorStop(1, "transparent");
    g.save();
    g.globalAlpha *= beam;
    g.fillStyle = light;
    g.beginPath();
    g.moveTo(-0.3, 0.2);
    g.lineTo(-0.95, 2.3);
    g.lineTo(0.95, 2.3);
    g.lineTo(0.3, 0.2);
    g.closePath();
    g.fill();
    g.restore();
  }
  // 天蓋
  g.fillStyle = accent;
  g.save();
  g.globalAlpha *= 0.6;
  g.beginPath();
  g.ellipse(0, -0.06, 0.46, 0.4, 0, Math.PI, 0);
  g.closePath();
  g.fill();
  g.restore();
  g.strokeStyle = ink;
  g.lineWidth = 0.035;
  g.beginPath();
  g.ellipse(0, -0.06, 0.46, 0.4, 0, Math.PI, 0);
  g.stroke();
  // 本体
  g.fillStyle = ink;
  g.beginPath();
  g.ellipse(0, 0.05, 1, 0.27, 0, 0, Math.PI * 2);
  g.fill();
  // ライト（順番に点滅する）
  for (let i = 0; i < 5; i += 1) {
    const x = (i - 2) * 0.36;
    const lit = 0.45 + 0.55 * Math.max(0, Math.sin(time / 260 - i * 0.9));
    g.save();
    g.globalAlpha *= lit;
    g.fillStyle = i % 2 ? colors[2] : accent;
    g.beginPath();
    g.arc(x, 0.09 + Math.abs(x) * 0.05, 0.065, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }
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
  const ufo = scene.kind === "ufo";
  // UFO は、横へすべりながら、ゆらゆら上下に揺れる
  const hover = Math.sin(progress * Math.PI * 5 + scene.y * 6);
  const x = scene.x * width + step * width * (swimming || falling ? 0.22 : ufo ? 0.46 : TRAVEL.rocket.x) * scene.direction + (ufo ? hover * width * 0.012 : 0);
  const y = swimming
    ? height * (0.37 + scene.y * 0.27) + Math.sin(progress * Math.PI * 2) * 9
    : ufo
      ? height * (0.2 + scene.y * 0.24) + Math.sin(progress * Math.PI * 7) * height * 0.016
      : height * (0.28 + scene.y * 0.30) + step * height * (falling ? 0.37 : meteor ? TRAVEL.meteor.y : TRAVEL.rocket.y);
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
    case "meteor": {
      const angle = Math.atan2(TRAVEL.meteor.y * height, TRAVEL.meteor.x * width);
      g.rotate(angle);
      const tail = 3.4;
      const glow = g.createLinearGradient(-tail, 0, 0, 0);
      glow.addColorStop(0, "transparent");
      glow.addColorStop(1, colors[2]);
      g.strokeStyle = glow;
      g.lineWidth = 0.055;
      g.moveTo(-tail, 0);
      g.lineTo(0, 0);
      g.stroke();
      g.beginPath();
      g.arc(0, 0, 0.105, 0, Math.PI * 2);
      g.fill();
      break;
    }
    case "rocket":
      drawRocket(g, scene, time, width, height, colors, ink);
      break;
    case "ufo":
      drawUfo(g, scene, progress, time, colors, ink, tilt(hover));
      break;
  }
  g.restore();
}
