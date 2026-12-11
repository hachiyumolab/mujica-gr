// ドリフター：拍とは別の時計で、スキンごとにふわっと現れて、漂って、消えるもの（魚・鳥・音符など）。
// 曲や再生の有無とは関係なく、いつも出る。数と間隔は、D.P.G.K. の強さのゲージに合わせて増える。
import { MAX_DOPAGAKI_INTENSITY, intensityRatio } from "./dopagakiSpace";

export type DrifterKind = "fish" | "bird" | "leaf" | "rocket" | "ufo" | "meteor" | "quarter" | "eighth" | "beamed" | "clef" | "bean" | "biscuit" | "heart" | "steam" | "jellyfish" | "brace" | "tilde" | "prompt";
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
  ocean: ["fish", "jellyfish"],
  forest: ["bird", "leaf"],
  terminal: ["brace", "tilde", "prompt"], // 波括弧・チルダ・プロンプト（>_）
  latte: ["bean", "biscuit", "heart", "steam"], // コーヒー豆・ビスケット・ラテアートのハート・湯気
  nebula: ["rocket", "meteor", "ufo", "meteor"], // ロケットは UFO と半分ずつ。流れ星は、これまでどおりの頻度
} as const;
const DURATION: Record<DrifterKind, number> = {
  fish: 5200, bird: 3600, leaf: 4800, rocket: 4000, ufo: 5200, meteor: 1700,
  quarter: 4600, eighth: 4600, beamed: 4800, clef: 5200, bean: 4800, biscuit: 5000, heart: 5000, steam: 5400, jellyfish: 6200, brace: 4800, tilde: 5000, prompt: 5200,
};
// 下からふわっと昇りながら揺れて消えるもの（音符・ラテのもの・クラゲ・ターミナルのもの）
const FLOATING: readonly DrifterKind[] = ["quarter", "eighth", "beamed", "clef", "bean", "biscuit", "heart", "steam", "jellyfish", "brace", "tilde", "prompt"];
const DEFAULT_INTENSITY = 65; // D.P.G.K. の強さの初期値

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
    if (!theme || !Object.prototype.hasOwnProperty.call(KINDS, theme)) return [];
    const choices = KINDS[theme as keyof typeof KINDS];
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

// ===== 描き方の方針 =====
// どのドリフターも、塗らずに、細い線だけで描く（抽象的で、儚く）。色は 1 色（パレットの色）。うっすらと、ふわっと現れて消える。
// 形は、Orb と同じく、直線ではなく弧と曲線を中心にする（棒もわずかに反らせる）。
const LINE = 0.045; // 線の太さ（ドリフターの大きさを 1 としたとき）
const FAINT = { dark: 0.62, light: 0.55 }; // 線の濃さ（暗い背景のほうを少し濃く）

// 線の描き方をそろえる
function lines(g: CanvasRenderingContext2D, color: string) {
  g.strokeStyle = color;
  g.lineWidth = LINE;
  g.lineCap = "round";
  g.lineJoin = "round";
}

// 昇るもの（音符・ラテのもの・クラゲ）：下からふわっと昇りながら左右に揺れ、透けて消える。線だけで描く。色はパレット（標準ではジャケットの色）から選ぶ。
function drawNote(
  g: CanvasRenderingContext2D, scene: Drifter, progress: number, fade: number,
  width: number, height: number, size: number, color: string, dark: boolean, time: number,
) {
  const sway = Math.sin(progress * Math.PI * 2 + scene.y * 6.28);
  const x = scene.x * width + sway * width * 0.03;
  const y = height * (0.62 + scene.y * 0.3 - progress * 0.44);
  g.save();
  g.globalAlpha = fade * (dark ? FAINT.dark : FAINT.light);
  lines(g, color);
  g.translate(x, y);
  g.rotate(sway * 0.2);
  const unit = scene.kind === "clef" ? size * 0.98 : size;
  g.scale(unit, unit);

  // 符頭は、輪郭だけ（傾けた楕円）
  const head = (cx: number, cy: number) => {
    g.beginPath();
    g.ellipse(cx, cy, 0.3, 0.21, -0.4, 0, Math.PI * 2);
    g.stroke();
  };
  // 棒は、ほんの少し反らせる（直線にしない）
  const stem = (cx: number, top: number, bottom: number) => {
    g.beginPath();
    g.moveTo(cx, bottom);
    g.quadraticCurveTo(cx + 0.07, (top + bottom) / 2, cx, top);
    g.stroke();
  };
  switch (scene.kind) {
    case "quarter":
      head(0, 0.62);
      stem(0.27, -0.95, 0.58);
      break;
    case "eighth":
      head(0, 0.62);
      stem(0.27, -0.95, 0.58);
      g.beginPath(); // 旗：1 本の線
      g.moveTo(0.27, -0.95);
      g.bezierCurveTo(0.34, -0.5, 0.8, -0.42, 0.7, 0.1);
      g.stroke();
      break;
    case "beamed": {
      head(-0.45, 0.62);
      head(0.45, 0.46);
      stem(-0.18, -0.9, 0.58);
      stem(0.72, -1.06, 0.42);
      g.beginPath(); // 連桁：2 本の弧
      g.moveTo(-0.18, -0.9);
      g.quadraticCurveTo(0.27, -1.16, 0.72, -1.06);
      g.moveTo(-0.18, -0.68);
      g.quadraticCurveTo(0.27, -0.94, 0.72, -0.84);
      g.stroke();
      break;
    }
    case "clef": {
      // ト音記号：下の小さな鉤から縦に上り、上で折り返して、中ほどで大きな渦を巻く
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
      break;
    }
    case "bean": {
      // コーヒー豆：傾いた楕円と、中央の S 字の溝
      g.rotate(-0.5);
      g.beginPath();
      g.ellipse(0, 0, 0.55, 0.36, 0, 0, Math.PI * 2);
      g.moveTo(-0.5, -0.04);
      g.bezierCurveTo(-0.16, -0.3, 0.16, 0.3, 0.5, 0.04);
      g.stroke();
      break;
    }
    case "biscuit": {
      // ビスケット：縁が波打つ丸と、小さな穴
      g.beginPath();
      for (let i = 0; i <= 72; i += 1) {
        const angle = (i / 72) * Math.PI * 2;
        const r = 0.52 + 0.035 * Math.sin(angle * 12);
        if (i === 0) g.moveTo(Math.cos(angle) * r, Math.sin(angle) * r);
        else g.lineTo(Math.cos(angle) * r, Math.sin(angle) * r);
      }
      g.stroke();
      for (const [dx, dy] of [[-0.18, -0.16], [0.16, -0.2], [0.02, 0.02], [-0.2, 0.2], [0.2, 0.15]]) {
        g.beginPath();
        g.arc(dx, dy, 0.035, 0, Math.PI * 2);
        g.stroke();
      }
      break;
    }
    case "heart": {
      // ラテアートのハート：二重の曲線
      for (const k of [1, 0.55]) {
        g.beginPath();
        g.moveTo(0, 0.55 * k);
        g.bezierCurveTo(-0.95 * k, -0.05 * k, -0.5 * k, -0.7 * k, 0, -0.25 * k);
        g.bezierCurveTo(0.5 * k, -0.7 * k, 0.95 * k, -0.05 * k, 0, 0.55 * k);
        g.stroke();
      }
      break;
    }
    case "jellyfish": {
      // クラゲ：脈打つ傘（波打つ縁）と、ゆらゆら揺れる足。すべて曲線
      const pulse = 1 + 0.1 * Math.sin(time / 420 + scene.start);
      g.scale(1 / pulse, pulse);
      g.beginPath();
      g.moveTo(-0.55, 0);
      g.bezierCurveTo(-0.55, -0.66, 0.55, -0.66, 0.55, 0);
      g.quadraticCurveTo(0.41, 0.14, 0.27, 0);
      g.quadraticCurveTo(0.14, 0.14, 0, 0);
      g.quadraticCurveTo(-0.14, 0.14, -0.27, 0);
      g.quadraticCurveTo(-0.41, 0.14, -0.55, 0);
      g.moveTo(-0.3, -0.22);
      g.quadraticCurveTo(0, -0.42, 0.3, -0.22);
      g.stroke();
      for (let i = 0; i < 5; i += 1) {
        const x0 = -0.4 + i * 0.2;
        const sway = Math.sin(time / 520 + i * 1.3 + scene.start);
        const long = i % 2 === 0 ? 1.2 : 0.85;
        g.beginPath();
        g.moveTo(x0, 0.06);
        g.bezierCurveTo(x0 + 0.16 * sway, 0.06 + long * 0.35, x0 - 0.16 * sway, 0.06 + long * 0.7, x0 + 0.1 * sway, 0.06 + long);
        g.stroke();
      }
      break;
    }
    case "brace": {
      // 波括弧 { } ：曲線の括弧を、少し離して 2 つ
      for (const side of [-1, 1]) {
        const x = side * 0.62;
        g.beginPath();
        g.moveTo(x - side * 0.2, -0.95);
        g.bezierCurveTo(x + side * 0.1, -0.95, x + side * 0.1, -0.6, x + side * 0.1, -0.35);
        g.bezierCurveTo(x + side * 0.1, -0.12, x + side * 0.2, 0, x + side * 0.38, 0);
        g.bezierCurveTo(x + side * 0.2, 0, x + side * 0.1, 0.12, x + side * 0.1, 0.35);
        g.bezierCurveTo(x + side * 0.1, 0.6, x + side * 0.1, 0.95, x - side * 0.2, 0.95);
        g.stroke();
      }
      break;
    }
    case "tilde": {
      // チルダ ~ ：ゆるやかな波線
      g.beginPath();
      g.moveTo(-1, 0.1);
      g.bezierCurveTo(-0.65, -0.55, -0.25, -0.55, 0, 0);
      g.bezierCurveTo(0.25, 0.55, 0.65, 0.55, 1, -0.1);
      g.stroke();
      break;
    }
    case "prompt": {
      // プロンプト >_ ：山形の矢印と、点滅する下線（直線のまま）
      g.beginPath();
      g.moveTo(-0.85, -0.45);
      g.lineTo(-0.2, 0);
      g.lineTo(-0.85, 0.45);
      g.stroke();
      const blink = 0.35 + 0.65 * (Math.sin(time / 240) > 0 ? 1 : 0.3);
      g.save();
      g.globalAlpha *= blink;
      g.beginPath();
      g.moveTo(0.1, 0.45);
      g.lineTo(0.85, 0.45);
      g.stroke();
      g.restore();
      break;
    }
    case "steam": {
      // 湯気：S 字にくねる 2 本の曲線
      for (const dx of [-0.16, 0.16]) {
        g.beginPath();
        g.moveTo(dx, 0.9);
        g.bezierCurveTo(dx - 0.45, 0.5, dx + 0.45, 0.1, dx, -0.3);
        g.bezierCurveTo(dx - 0.4, -0.7, dx + 0.3, -0.9, dx + 0.05, -1.2);
        g.stroke();
      }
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

// 尾を引く線（先へ向かって濃くなり、後ろへ消える）。ゆるい弧にする
function wake(g: CanvasRenderingContext2D, from: number, to: number, color: string, width = LINE, bow = 0.22) {
  const line = g.createLinearGradient(from, 0, to, 0);
  line.addColorStop(0, "transparent");
  line.addColorStop(1, color);
  g.strokeStyle = line;
  g.lineWidth = width;
  g.beginPath();
  g.moveTo(from, bow);
  g.quadraticCurveTo((from + to) / 2, -bow * 0.6, to, 0);
  g.stroke();
}

// ロケット：卵形の胴・反った翼・丸い窓・後ろの炎。直線を使わず、すべて曲線の線だけ。
// 魚に見えないよう、後ろに尾びれの形を置かない（炎は、ゆらめく 3 本の曲線）。飛び方は、まっすぐ（曲がらない）
function drawRocket(
  g: CanvasRenderingContext2D, scene: Drifter, time: number, width: number, height: number, color: string, flameColor: string,
) {
  g.rotate(Math.atan2(TRAVEL.rocket.y * height, TRAVEL.rocket.x * width));
  lines(g, color);
  // 胴：先が尖った、卵形の 1 本の閉じた曲線
  g.beginPath();
  g.moveTo(1.1, 0);
  g.bezierCurveTo(0.74, -0.36, -0.1, -0.38, -0.56, -0.22);
  g.bezierCurveTo(-0.74, -0.12, -0.74, 0.12, -0.56, 0.22);
  g.bezierCurveTo(-0.1, 0.38, 0.74, 0.36, 1.1, 0);
  g.stroke();
  // 翼：後ろへ反る弧
  for (const side of [-1, 1]) {
    g.beginPath();
    g.moveTo(0.05, side * 0.33);
    g.quadraticCurveTo(-0.5, side * 0.4, -0.8, side * 0.78);
    g.quadraticCurveTo(-0.66, side * 0.46, -0.58, side * 0.2);
    g.stroke();
  }
  // 窓
  g.beginPath();
  g.arc(0.24, 0, 0.12, 0, Math.PI * 2);
  g.stroke();
  // 炎：ゆらめく 3 本の曲線
  g.strokeStyle = flameColor;
  for (let k = -1; k <= 1; k += 1) {
    const length = (k === 0 ? 0.85 : 0.55) * (0.75 + 0.25 * Math.sin(time / 55 + k * 1.7 + scene.start));
    const sway = Math.sin(time / 90 + k * 2.1) * 0.08;
    g.beginPath();
    g.moveTo(-0.76, k * 0.12);
    g.quadraticCurveTo(-0.76 - length * 0.5, k * 0.12 + sway + k * 0.06, -0.76 - length, k * 0.12 * 0.4 - sway);
    g.stroke();
  }
}

// UFO：丸い天蓋・平たい本体・点滅する小さなライト。ときどき、下へ光の筋（2 本の線）を出す。すべて線だけ
function drawUfo(
  g: CanvasRenderingContext2D, progress: number, time: number, color: string, lightColor: string, lean: number,
) {
  g.rotate(lean);
  lines(g, color);
  // 光の筋（進みの中ほどで、ふわっと）
  const beam = Math.max(0, Math.sin(progress * Math.PI * 3 - 0.6)) ** 2;
  if (beam > 0.02) {
    const light = g.createLinearGradient(0, 0.25, 0, 2.2);
    light.addColorStop(0, color);
    light.addColorStop(1, "transparent");
    g.save();
    g.globalAlpha *= beam;
    g.strokeStyle = light;
    g.beginPath();
    g.moveTo(-0.3, 0.25);
    g.quadraticCurveTo(-0.78, 1.0, -0.95, 2.2);
    g.moveTo(0.3, 0.25);
    g.quadraticCurveTo(0.78, 1.0, 0.95, 2.2);
    g.stroke();
    g.restore();
  }
  // 天蓋（半円の線）
  g.beginPath();
  g.ellipse(0, -0.02, 0.46, 0.4, 0, Math.PI, 0);
  g.stroke();
  // 本体と、その下の弧
  g.beginPath();
  g.ellipse(0, 0.05, 1, 0.27, 0, 0, Math.PI * 2);
  g.moveTo(-0.5, 0.3);
  g.quadraticCurveTo(0, 0.5, 0.5, 0.3);
  g.stroke();
  // ライト（順番に点滅する小さな輪）
  for (let i = 0; i < 5; i += 1) {
    const x = (i - 2) * 0.36;
    const lit = 0.3 + 0.7 * Math.max(0, Math.sin(time / 260 - i * 0.9));
    g.save();
    g.globalAlpha *= lit;
    g.strokeStyle = i % 2 ? lightColor : color;
    g.beginPath();
    g.arc(x, 0.09 + Math.abs(x) * 0.05, 0.05, 0, Math.PI * 2);
    g.stroke();
    g.restore();
  }
}

export function drawDrifter(
  g: CanvasRenderingContext2D, scene: Drifter, time: number, width: number, height: number,
  colors: readonly string[], _ink: string, dark: boolean,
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
  const accent = colors[scene.tint] ?? colors[0];

  if (FLOATING.includes(scene.kind)) {
    drawNote(g, scene, progress, fade, width, height, size, accent, dark, time);
    return;
  }

  g.save();
  g.globalAlpha = fade * (dark ? FAINT.dark : FAINT.light);
  lines(g, accent);
  g.translate(x, y);
  g.scale(size * scene.direction, size);

  switch (scene.kind) {
    case "fish": {
      // 輪郭だけの魚：アーモンド形の胴と、V 字の尾
      const tail = 0.3 + 0.12 * Math.sin(progress * Math.PI * 12);
      g.beginPath();
      g.moveTo(0.85, 0);
      g.quadraticCurveTo(0.1, -0.52, -0.6, 0);
      g.quadraticCurveTo(0.1, 0.52, 0.85, 0);
      g.moveTo(-0.52, 0);
      g.quadraticCurveTo(-0.85, -tail * 0.2, -1.05, -tail);
      g.moveTo(-0.52, 0);
      g.quadraticCurveTo(-0.85, tail * 0.2, -1.05, tail);
      g.stroke();
      break;
    }
    case "leaf":
      // 輪郭だけの葉：アーモンド形と、中心の葉脈
      g.rotate(progress * 5);
      g.beginPath();
      g.moveTo(-0.7, 0);
      g.quadraticCurveTo(0, -0.5, 0.7, 0);
      g.quadraticCurveTo(0, 0.5, -0.7, 0);
      g.moveTo(-0.7, 0);
      g.quadraticCurveTo(0, 0.08, 0.7, 0);
      g.stroke();
      break;
    case "bird": {
      // 羽ばたく 2 本の弧だけ（遠くの鳥のように）
      const flap = 0.3 + 0.22 * Math.sin(progress * Math.PI * 11);
      g.beginPath();
      g.moveTo(-0.95, 0.12);
      g.quadraticCurveTo(-0.5, -flap * 1.9, 0, 0);
      g.quadraticCurveTo(0.5, -flap * 1.9, 0.95, 0.12);
      g.stroke();
      break;
    }
    case "meteor": {
      g.rotate(Math.atan2(TRAVEL.meteor.y * height, TRAVEL.meteor.x * width));
      wake(g, -3.4, 0, colors[2], LINE * 0.9);
      lines(g, accent);
      g.beginPath();
      g.arc(0.02, 0, 0.09, 0, Math.PI * 2);
      g.stroke();
      break;
    }
    case "rocket":
      drawRocket(g, scene, time, width, height, accent, colors[2]);
      break;
    case "ufo":
      drawUfo(g, progress, time, accent, colors[2], tilt(hover));
      break;
  }
  g.restore();
}
