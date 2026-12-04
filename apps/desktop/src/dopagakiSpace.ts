// ドパガキモードの宇宙（背景の球体とパネルの透け具合）の計算。描画は DopagakiGalaxy.tsx。

export const MIN_DOPAGAKI_INTENSITY = 35;
export const MAX_DOPAGAKI_INTENSITY = 100;
const PANEL_DENSE = 50; // いちばん弱いときのパネルの濃さ（%）
const PANEL_THIN = 35; // いちばん強いときの濃さ（%）

export const clampIntensity = (value: number) =>
  Math.max(MIN_DOPAGAKI_INTENSITY, Math.min(MAX_DOPAGAKI_INTENSITY, Math.round(value / 5) * 5));

// 強さの範囲の中の位置（0〜1）
export const intensityRatio = (intensity: number) =>
  Math.max(0, Math.min(1, (intensity - MIN_DOPAGAKI_INTENSITY) / (MAX_DOPAGAKI_INTENSITY - MIN_DOPAGAKI_INTENSITY)));

// パネルの濃さ（%）。強くするほど薄くして、宇宙を見せる
export const panelOpacity = (intensity: number) => Math.round(PANEL_DENSE - (PANEL_DENSE - PANEL_THIN) * intensityRatio(intensity));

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
