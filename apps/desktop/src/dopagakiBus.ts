// ドパガキモードの「今の音」を配る場所。音を読むのは Dopagaki.tsx の描画ループ 1 つだけにして、
// 円形スペクトラムなどは、ここから受け取って描く（解析を二重にしない）。
import { SPECTRUM_BANDS } from "./player/spectrum";

export type DopaFrame = {
  time: number; // performance.now() の時刻
  bands: Float32Array; // 低い音から高い音まで、0〜1
  beat: boolean; // この瞬間に拍（低音の立ち上がり）があった
  kick: number; // 拍の強さ（0〜1。拍がないときは 0）
  drive: number; // 鳴っている曲のノリ（0〜1。ドンシャン系ほど大きい）
  impact: number; // この瞬間に盛り上がりの入り（サビ入り・ドロップ）が来た強さ（0〜1。来ていなければ 0）
  charge: number; // 盛り上がりの入りが近づいている度合い（0〜1。直前に溜めを作るため）
};

export const silentFrame = (time: number): DopaFrame => ({ time, bands: new Float32Array(SPECTRUM_BANDS), beat: false, kick: 0, drive: 0, impact: 0, charge: 0 });

const listeners = new Set<(frame: DopaFrame) => void>();

export function publishDopaFrame(frame: DopaFrame): void {
  listeners.forEach((listener) => listener(frame));
}

export function subscribeDopaFrames(listener: (frame: DopaFrame) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// プレイリストに入れた・作ったときの「ぶわっ」を頼む口。描くのは DopagakiTrail（オフのときは誰も聞いていないので、何も起きない）
export type DopaBurst = {
  kind: "add" | "create"; // 既存のプレイリストに入れた／新しく作った
  x?: number; // 噴き上げる場所（画面の座標）。無ければ行の中央
  y?: number;
  row?: Element | null; // 入ったプレイリストの行（受け止めて弾み、光る）
  label?: string; // 運んだもの（曲・アルバムなど）の名前。カードにして、行へ吸い込ませる
  count?: number; // 増えた曲の数（0 なら、すでに入っていた）
};

const burstListeners = new Set<(burst: DopaBurst) => void>();

export function burstDopaGlitter(burst: DopaBurst): void {
  burstListeners.forEach((listener) => listener(burst));
}

export function subscribeDopaBursts(listener: (burst: DopaBurst) => void): () => void {
  burstListeners.add(listener);
  return () => {
    burstListeners.delete(listener);
  };
}
