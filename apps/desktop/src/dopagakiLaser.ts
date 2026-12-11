// D.P.G.K.モードの、盛り上がりの入り（サビ入り・ドロップ）のレーザーを 3D で計算する。描くのは DopagakiGalaxy.tsx。
// 発射口はステージの決まった位置に固定し、出し方（パターン）を入りのたびに変える。
// 座標は球体の中心が原点で、単位は球体の半径。x は右、y は下、z は手前（見ている人の側）が正。
// 光は球体と同じ空間にあるので、マウスで球体の向きを変えると、レーザーも一緒に回る。
import { laserAngles, type ViewAngles } from "./dopagakiSpace";

export type Vec3 = { x: number; y: number; z: number };
export type Beam = { origin: Vec3; dir: Vec3; color: number; weight: number }; // weight は濃さ（0〜1）
export type LaserPattern = "fan" | "scissors" | "tunnel";
export const LASER_PATTERNS: LaserPattern[] = ["fan", "scissors", "tunnel"];

export const CAMERA_Z = 6; // 見ている人の位置（球体の半径の 6 倍手前）
const NEAR_Z = CAMERA_Z * 0.85; // これより手前は描かない（目の直前で切る）
const BEAM_LENGTH = 16;
export const SCATTER_UNTIL = 0.2; // 入った直後、ばらばらの向きに出す長さ（レーザー全体に対する割合。約 0.7 秒）
// ばらばらの向きを切り替える間隔（同上。0.1 × 3.4 秒＝ 0.34 秒）。
// 向きがぱっと変わるのは明滅と同じに見えるので、守る線（1 秒に 3 回を超える明滅をしない）に収める。
// 0.04（約 0.14 秒ごと＝1 秒に約 7 回）だと、光に敏感な人には危ない速さだった
const SCATTER_STEP = 0.1;
export const HIT_AGE = 0.06; // 1 本が見ている人の目に当たる時刻（同上。入ってから約 0.2 秒）
const SCAN_UNTIL = 0.2;

const unit = (v: Vec3): Vec3 => {
  const length = Math.hypot(v.x, v.y, v.z) || 1;
  return { x: v.x / length, y: v.y / length, z: v.z / length };
};

// 発射口（固定）：床に 3 つ、左右の高い位置に 2 つ、球体の後ろに輪で 6 つ
export const RIGS = {
  floor: [{ x: -2.6, y: 2.4, z: -0.6 }, { x: 0, y: 2.6, z: -0.8 }, { x: 2.6, y: 2.4, z: -0.6 }],
  wings: [{ x: -3.4, y: -1.6, z: -1.2 }, { x: 3.4, y: -1.6, z: -1.2 }],
  ring: Array.from({ length: 6 }, (_, i) => ({ x: Math.cos((i / 6) * Math.PI * 2) * 2.4, y: Math.sin((i / 6) * Math.PI * 2) * 2.4, z: -2.2 })),
};

// 向き（マウス）に合わせて回す。DopagakiSpace の projectPoint と同じ回し方
export function rotate(v: Vec3, angles: ViewAngles): Vec3 {
  let { x, y, z } = v;
  [x, z] = [x * Math.cos(angles.yaw) + z * Math.sin(angles.yaw), z * Math.cos(angles.yaw) - x * Math.sin(angles.yaw)];
  [y, z] = [y * Math.cos(angles.pitch) + z * Math.sin(angles.pitch), z * Math.cos(angles.pitch) - y * Math.sin(angles.pitch)];
  return { x, y, z };
}

// 回したあとの点を、画面へ写す（手前ほど大きい）。目より手前なら null
export function project(v: Vec3) {
  if (v.z >= NEAR_Z) return null;
  const scale = CAMERA_Z / (CAMERA_Z - v.z);
  return { x: v.x * scale, y: v.y * scale, scale };
}

// 毎回同じになる乱数（a, b から 0〜1）
const hash = (a: number, b: number) => {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return s - Math.floor(s);
};

// パターンごとの光（回す前）
function patternBeams(pattern: LaserPattern, age: number, count: number): Beam[] {
  const beams: Beam[] = [];
  if (pattern === "fan") {
    // 扇：床から扇が開いて左右に振れ、ときどき手前へ倒れてくる
    RIGS.floor.forEach((origin, e) => {
      laserAngles(age, e - 1, count).forEach((angle, k) => {
        beams.push({ origin, dir: unit({ x: Math.sin(angle), y: -Math.cos(angle), z: -0.35 + 0.3 * Math.sin(age * Math.PI * 2 + e) }), color: (e + k) % 3, weight: 1 });
      });
    });
  } else if (pattern === "scissors") {
    // はさみ：左右の高い位置から斜めに出て、交差したまま閉じたり開いたりする
    const cross = Math.sin(age * Math.PI * 3) * 0.45;
    RIGS.wings.forEach((origin, e) => {
      const side = e === 0 ? 1 : -1;
      const toward = Math.atan2(-origin.y, -origin.x);
      for (let k = 0; k < count; k += 1) {
        const angle = toward + side * cross + (count > 1 ? k / (count - 1) - 0.5 : 0) * 0.7;
        beams.push({ origin, dir: unit({ x: Math.cos(angle), y: Math.sin(angle), z: -0.15 }), color: (e * 2 + k) % 3, weight: 1 });
      }
    });
  } else {
    // トンネル：球体の後ろの輪から、こちらへ円すい状に広がりながら回る
    const per = Math.max(1, Math.round(count / 2));
    const turn = age * Math.PI * 1.4;
    RIGS.ring.forEach((origin, e) => {
      for (let k = 0; k < per; k += 1) {
        const angle = (e / RIGS.ring.length) * Math.PI * 2 + turn + (k / per) * 0.5;
        beams.push({ origin, dir: unit({ x: Math.cos(angle) * 0.45, y: Math.sin(angle) * 0.45, z: 1 }), color: (e + k) % 3, weight: 1 });
      }
    });
  }
  return beams;
}

// 入った直後の、ばらばらの向き（短い間隔で切り替わる。seed で入りごとに変える）
function scatterBeams(age: number, count: number, seed: number): Beam[] {
  const step = Math.floor(age / SCATTER_STEP);
  return [...RIGS.floor, ...RIGS.wings].flatMap((origin, e) =>
    Array.from({ length: count }, (_, k) => {
      const r = (n: number) => hash(seed + step * 7 + e * 3 + n, k);
      return { origin, dir: unit({ x: r(1) * 2 - 1, y: -0.3 - r(2), z: r(3) * 1.1 - 0.5 }), color: (e + k) % 3, weight: 1 };
    }),
  );
}

// 目に当たる 1 本（回したあとの空間で作る）：床の真ん中から、横に振れながらこちらを向き、HIT_AGE に目に当たる
export function scanBeam(age: number, angles: ViewAngles): Beam | null {
  if (age >= SCAN_UNTIL) return null;
  const origin = rotate(RIGS.floor[1], angles);
  const toward = unit({ x: -origin.x, y: -origin.y, z: CAMERA_Z - origin.z });
  const across = unit({ x: toward.z, y: 0, z: -toward.x }); // 横向き
  const swing = Math.tan(Math.max(-1.2, Math.min(1.2, (age - HIT_AGE) * 9)));
  const dir = unit({ x: toward.x + across.x * swing, y: toward.y + across.y * swing, z: toward.z + across.z * swing });
  return { origin, dir, color: 0, weight: 1 - age / SCAN_UNTIL };
}

// その瞬間の光（回したあと）。入った直後はばらばら、そのあとパターンへなめらかにつなぐ
export function beamsAt(pattern: LaserPattern, age: number, count: number, angles: ViewAngles, seed: number): Beam[] {
  const blend = Math.max(0, Math.min(1, (age - SCATTER_UNTIL + 0.05) / 0.1)); // パターンの濃さ
  const beams: Beam[] = [];
  if (blend > 0) patternBeams(pattern, age, count).forEach((beam) => beams.push({ ...beam, weight: beam.weight * blend }));
  if (blend < 1) scatterBeams(age, count, seed).forEach((beam) => beams.push({ ...beam, weight: beam.weight * (1 - blend) }));
  const turned = beams.map((beam) => ({ ...beam, origin: rotate(beam.origin, angles), dir: rotate(beam.dir, angles) }));
  const scan = scanBeam(age, angles);
  if (scan) turned.push(scan);
  return turned;
}

// 光を、画面に描く線にする（回したあとの光から）。目の直前で切る。発射口が目より手前なら null
export function segment(beam: Beam) {
  const end = { x: beam.origin.x + beam.dir.x * BEAM_LENGTH, y: beam.origin.y + beam.dir.y * BEAM_LENGTH, z: beam.origin.z + beam.dir.z * BEAM_LENGTH };
  if (beam.origin.z >= NEAR_Z) return null;
  if (end.z >= NEAR_Z) {
    const t = (NEAR_Z - 0.001 - beam.origin.z) / (end.z - beam.origin.z);
    end.x = beam.origin.x + (end.x - beam.origin.x) * t;
    end.y = beam.origin.y + (end.y - beam.origin.y) * t;
    end.z = NEAR_Z - 0.001;
  }
  const from = project(beam.origin);
  const to = project(end);
  if (!from || !to) return null;
  return { from, to, toward: end.z > beam.origin.z }; // toward：こちらへ向かってくる光
}

// 光が目にどれだけまっすぐ向いているか（1 で真正面）
export function facing(beam: Beam) {
  const toward = unit({ x: -beam.origin.x, y: -beam.origin.y, z: CAMERA_Z - beam.origin.z });
  return beam.dir.x * toward.x + beam.dir.y * toward.y + beam.dir.z * toward.z;
}

// ホワイトアウトの出方（0〜1）。当たってから 0.09 秒で最大になり、すぐ引いて、1.5 秒で消える
export function veilEnvelope(ms: number) {
  if (ms < 0 || ms >= 1500) return 0;
  return ms < 90 ? ms / 90 : Math.exp(-(ms - 90) / 380);
}
