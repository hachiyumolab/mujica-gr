import { inEveryLanguage } from "./i18n";
import type { MessageKey } from "./i18n/messages";
// D.P.G.K.モードの宇宙（背景の球体とパネルの透け具合）の計算。描画は DopagakiGalaxy.tsx。

export const MIN_DOPAGAKI_INTENSITY = 35;
export const MAX_DOPAGAKI_INTENSITY = 100;
export const LIMIT_BREAK_INTENSITY = 101; // 限界突破（100 で、さらに右へ押し込むと切り替わる）
export const LIMIT_BREAK_PUSH = 72; // 限界突破に必要な押し込み（スライダーの右端から px）
const RUBBER_MAX = 28; // 押し込んだときに伸びる上限（px）

// ゴムのように、押し込むほど伸びにくくなる（ラバーバンド）
export const rubberBand = (over: number) => (over > 0 ? RUBBER_MAX * (1 - Math.exp(-over / 60)) : 0);

// 画面に出す数字は 10〜100%（5 刻み）。中で使う強さは 35〜100 のまま（35 より弱いと演出がほとんど見えないため）。
// 利用者には「いちばん弱い＝10%」と見せる
export const MIN_SHOWN = 10;
export const SHOWN_STEP = 5;
export const shownIntensity = (value: number) => {
  const shown = MIN_SHOWN + ((value - MIN_DOPAGAKI_INTENSITY) * (MAX_DOPAGAKI_INTENSITY - MIN_SHOWN)) / (MAX_DOPAGAKI_INTENSITY - MIN_DOPAGAKI_INTENSITY);
  return Math.max(MIN_SHOWN, Math.min(MAX_DOPAGAKI_INTENSITY, Math.round(shown / SHOWN_STEP) * SHOWN_STEP));
};
export const intensityFromShown = (shown: number) =>
  MIN_DOPAGAKI_INTENSITY + ((shown - MIN_SHOWN) * (MAX_DOPAGAKI_INTENSITY - MIN_DOPAGAKI_INTENSITY)) / (MAX_DOPAGAKI_INTENSITY - MIN_SHOWN);

// 保存された強さを読む。限界突破（101）はそのまま、それ以外は画面の目盛りにそろえる
export const normalizeIntensity = (value: number) => (value === LIMIT_BREAK_INTENSITY ? value : clampIntensity(value));
const PANEL_DENSE = 50; // いちばん弱いときのパネルの濃さ（%）
const PANEL_THIN = 35; // いちばん強いときの濃さ（%）
const PANEL_HYPER = 28; // 限界突破の濃さ（%）。奥の宇宙をもっと見せる

export const clampIntensity = (value: number) => intensityFromShown(shownIntensity(value));

// 強さの範囲の中の位置（0〜1）
export const intensityRatio = (intensity: number) =>
  Math.max(0, Math.min(1, (intensity - MIN_DOPAGAKI_INTENSITY) / (MAX_DOPAGAKI_INTENSITY - MIN_DOPAGAKI_INTENSITY)));

// パネルの濃さ（%）。強くするほど薄くして、宇宙を見せる
export const panelOpacity = (intensity: number) => Math.round(PANEL_DENSE - (PANEL_DENSE - PANEL_THIN) * intensityRatio(intensity));

// 「D.P.G.K.UIスライダー」1 本の値から、すべての演出の強さを決める。
// 途中の値で急に現れる演出は作らず、弱いときから少しずつ出て、強くするほど大きく・多くなる
export function dopaLevels(intensity: number) {
  const ratio = intensityRatio(intensity);
  const between = (weak: number, strong: number) => weak + (strong - weak) * ratio;
  // 100：量と勢いの上限を外し、残像・色収差・光の帯・ワープ・グリッチなどを足す（以前の「限界突破」と同じ派手さ）。
  // 限界突破（100 で、さらに押し込む）：その上をいく。量を 1.6 倍にし、揺れ・残像・光の帯・ワープなどを大きく・長くする。
  // どちらも守る線（1 秒に 3 回を超える明滅をしない・赤の全画面点滅をしない・画面全体を明るくするのは入りに 1 回だけ）は変えない。
  // ホワイトアウトは 100 でも 6 割まで、限界突破だけ 8 割まで
  const limit = intensity >= MAX_DOPAGAKI_INTENSITY;
  const hyper = intensity > MAX_DOPAGAKI_INTENSITY;
  const boost = (value: number, times: number) => (hyper ? value * times * 1.6 : limit ? value * times : value);
  return {
    limit, // 100 以上：派手な演出を足す
    hyper, // 限界突破：さらに大きく・長く
    panel: hyper ? PANEL_HYPER : panelOpacity(intensity), // パネルの濃さ（%）
    shake: hyper ? 14 : 6, // 拍で背景を揺らす幅（px）
    punch: hyper ? 0.14 : 0.08, // 盛り上がりの入りで、背景をぐっと寄せる大きさ
    chroma: hyper ? 14 : 7, // 拍で色がずれる幅（色収差、px）
    echoes: hyper ? 5 : limit ? 3 : 1, // 衝撃波の輪の数
    ribbons: hyper ? 7 : 4, // 主役の周りを走る光の帯の数
    warpMs: hyper ? 2200 : 1400, // 入りの直後、星が光の筋になって流れる長さ
    glitchMs: hyper ? 600 : 380, // 入りの直後、横の帯がずれる長さ
    miniEvery: hyper ? 8 : 16, // 入りでなくても、この拍ごとに小さなレーザーを出す（ホワイトアウトはしない）
    nebula: between(0.6, 1), // 星雲の明るさ
    sphere: between(0.55, 1), // 球体の濃さ
    shards: Math.round(boost(between(8, 64), 1.55)), // 破片の数
    wave: between(0.1, 0.45), // 衝撃波の濃さ
    tilt: between(0.6, 1), // マウスで向きが変わる幅
    drift: between(0.45, 1), // 球体の位置が動く幅
    glitterLife: Math.round(between(500, 950)), // マウスの軌跡のグリッターが残る時間（ミリ秒）
    glitterSize: between(1.7, 3.2), // グリッターの大きさ
    glitterRate: boost(between(0.12, 0.5), 1.6), // 動いた距離 1px あたりの、グリッターの数
    glitterSpread: between(10, 24), // 軌跡の太さ（カーソルからどれだけ離れて生まれるか、px）
    burstCount: Math.round(boost(between(70, 260), 2)), // プレイリストに入れたときに噴き上がるグリッターの数
    burstSpeed: boost(between(260, 620), 1.25), // 噴き上がる勢い（1 秒あたり px）
    burstLife: Math.round(between(900, 1700)), // 噴き上がったグリッターが残る時間（ミリ秒）
    laser: between(0.35, 1), // 盛り上がりの入りのレーザーの濃さ
    laserBeams: Math.round(boost(between(3, 6), 2)), // 発射口 1 つあたりのレーザーの本数
    flare: between(0.4, 1), // 盛り上がりの入りの、横に伸びる光（レンズフレア）の濃さ
    veil: hyper ? 0.8 : between(0.3, 0.6), // レーザーが目に当たったときのホワイトアウトの濃さ（100 でも 6 割まで。限界突破だけ 8 割）
    blackout: between(0.2, 0.45), // 盛り上がりの入りの直前に、画面を暗くする濃さ
  };
}

export type ViewAngles = { yaw: number; pitch: number };
const MAX_YAW = 0.9; // 左右に振る角度（ラジアン）
const MAX_PITCH = 0.65; // 上下に振る角度

// 窓の中のマウスの位置から、球体の向きを決める（中央なら正面。窓の外は端と同じ）
export function viewAngles(x: number, y: number, width: number, height: number): ViewAngles {
  const across = (value: number, size: number) => (size > 0 ? Math.max(-1, Math.min(1, (value / size) * 2 - 1)) : 0);
  return { yaw: across(x, width) * MAX_YAW, pitch: across(y, height) * MAX_PITCH };
}

// 球面の点（緯度 phi・経度 theta・中心からの距離 length）を、向きを付けて画面の座標にする。
// 返す depth は、手前が正・奥が負
export function projectPoint(phi: number, theta: number, length: number, angles: ViewAngles) {
  let x = Math.sin(phi) * Math.cos(theta) * length;
  let y = Math.cos(phi) * -length;
  let z = Math.sin(phi) * Math.sin(theta) * length;
  [x, z] = [x * Math.cos(angles.yaw) + z * Math.sin(angles.yaw), z * Math.cos(angles.yaw) - x * Math.sin(angles.yaw)];
  [y, z] = [y * Math.cos(angles.pitch) + z * Math.sin(angles.pitch), z * Math.cos(angles.pitch) - y * Math.sin(angles.pitch)];
  const perspective = length > 0 ? 1 + z / (length * 4.5) : 1;
  return { x: x * perspective, y: y * perspective, depth: length > 0 ? z / length : 0 };
}

// 球体を、本来の場所からどれだけ動かすか（球体の半径に対する割合）。
// マウスの方へ寄り、演出の時計（ミリ秒）に合わせてゆっくり漂う。
// 再生画面はジャケットの後ろに置くので、控えめにする
export function sphereDrift(angles: ViewAngles, clock: number, drift: number, behindArt: boolean) {
  const reach = drift * (behindArt ? 0.45 : 1);
  return {
    x: ((angles.yaw / MAX_YAW) * 0.9 + Math.sin(clock / 3100) * 0.45) * reach,
    y: ((angles.pitch / MAX_PITCH) * 0.6 + Math.sin(clock / 2300) * 0.3) * reach,
  };
}

export type Spring = { value: number; speed: number }; // speed は 1 秒あたり
const STIFFNESS = 70; // ばねの強さ
const DAMPING = 8; // 揺れの収まりやすさ（小さいほど、よく揺れる）

// ばねで目標へ寄せる。少し行きすぎてから戻るので、重さがあるように見える。
// コマが飛んでも暴れないように、細かく区切って進める
export function springStep(spring: Spring, target: number, dtMs: number) {
  for (let left = Math.min(dtMs, 100); left > 0; left -= 8) {
    const dt = Math.min(8, left) / 1000;
    spring.speed += ((target - spring.value) * STIFFNESS - spring.speed * DAMPING) * dt;
    spring.value += spring.speed * dt;
  }
}

// 速く動くほど、進む向きに伸びる（0〜0.18）。speed は 1 秒に半径の何倍進むか
export const stretchOf = (speed: number) => Math.min(0.18, Math.max(0, speed - 0.15) * 0.12);

// ===== 盛り上がりの入り（サビ入り・ドロップ）の光 =====
export const LASER_MS = 3400; // レーザーが出ている長さ
export const FLARE_MS = 1100; // 横に伸びる光が消えるまで

// 光の出方（0〜1）。一瞬で立ち上がり、ゆっくり消える。age は 0〜1
export function dropEnvelope(age: number) {
  if (age < 0 || age >= 1) return 0;
  return age < 0.04 ? age / 0.04 : (1 - (age - 0.04) / 0.96) ** 1.6;
}

// レーザーの向き（真上が 0、右が正のラジアン）。扇が一気に開き、左右に 2 往復振る。
// emitter は発射口の位置で -1（左）・0（中央）・1（右）。左右の発射口は鏡写しに動いて、光が交差する
export function laserAngles(age: number, emitter: number, count: number): number[] {
  const open = 1 - (1 - Math.min(1, Math.max(0, age) * 5)) ** 3;
  const spread = 0.12 + 0.95 * open;
  const sweep = Math.sin(age * Math.PI * 4) * 0.35 * open;
  const lean = -emitter * 0.25; // 外側の発射口は、内側へ向ける
  const side = emitter === 0 ? 0.5 : -emitter;
  return Array.from({ length: count }, (_, k) => lean + sweep * side + (count > 1 ? k / (count - 1) - 0.5 : 0) * spread);
}

// ===== ボタンを押したときの光り方 =====
export type PressKind = "play" | "pause" | "next" | "prev" | "shuffle" | "shuffle-off" | "like" | "like-off" | "star" | "star-off" | "repeat" | "remove" | "mix-off" | "automix" | "remix" | "default";

// 選んだつなぎ方に合わせて画面の演出を決める。
export function mixPressKind(mode: string | null): "mix-off" | "automix" | "remix" | null {
  if (mode === "off") return "mix-off";
  if (mode === "automix" || mode === "remix") return mode;
  return null;
}

// ボタンの名前（data-dopa・aria-label・文字）から、光り方を決める。
// 名前は言語で変わるので、すべての言語の言い方を集めて見分ける（言語を変えても、光り方が変わらないように）
const wordCache = new Map<string, string[]>();
const wordsOf = (...keys: MessageKey[]): string[] => {
  const id = keys.join("|");
  let words = wordCache.get(id);
  if (!words) wordCache.set(id, (words = keys.flatMap((key) => inEveryLanguage(key)).map((word) => word.toLowerCase())));
  return words;
};
// 「{name}」を再生 のような、名前をはさんだ言い方（前と後ろ）。どの言語のものでも、前後が合えば再生とみなす
const playNamedFrames = (): [string, string][] => {
  const id = "lib.playNamed";
  let frames = frameCache.get(id);
  if (!frames) frameCache.set(id, (frames = inEveryLanguage("lib.playNamed").map((text) => text.toLowerCase().split("{name}") as [string, string])));
  return frames;
};
const frameCache = new Map<string, [string, string][]>();

export function pressKindOf(name: string): PressKind {
  const label = name.trim();
  if (/^(play|pause|next|prev|shuffle|repeat|remove|like|star)$/.test(label)) return label as PressKind; // data-dopa で直接決めたとき
  const lower = label.toLowerCase();
  const has = (words: string[]) => words.some((word) => word.length > 0 && lower.includes(word));
  const starts = (words: string[]) => words.some((word) => word.length > 0 && lower.startsWith(word));
  if (has(wordsOf("common.delete", "lib.remove", "lib.deleteDownload"))) return "remove";
  if (has(wordsOf("player.shuffle"))) return "shuffle";
  if (has(wordsOf("player.repeat"))) return "repeat";
  if (starts(wordsOf("player.next"))) return "next";
  if (starts(wordsOf("player.prev"))) return "prev";
  if (wordsOf("player.pause").includes(lower)) return "pause";
  if (wordsOf("player.play").includes(lower) || playNamedFrames().some(([before, after]) => lower.startsWith(before) && lower.endsWith(after) && lower.length > before.length + after.length)) return "play";
  return "default";
}
