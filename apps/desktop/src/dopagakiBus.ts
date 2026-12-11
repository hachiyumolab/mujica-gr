// D.P.G.K.モードの「今の音」を配る場所。音を読むのは Dopagaki.tsx の描画ループ 1 つだけにして、
// 円形スペクトラムなどは、ここから受け取って描く（解析を二重にしない）。
import type { PressKind } from "./dopagakiSpace";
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
  kind: "add" | "create" | "remove" | "press" | "correct"; // 入れた／作った／消した／ボタンを押した／ゲームで正解した
  x?: number; // 噴き上げる場所（画面の座標）。無ければ行の中央
  y?: number;
  row?: Element | null; // 入ったプレイリストの行（受け止めて弾み、光る）
  label?: string; // 運んだもの（曲・アルバムなど）の名前。カードにして、行へ吸い込ませる
  count?: number; // 増えた曲の数（0 なら、すでに入っていた）。correct のときは、連続正解の数（1 から）
  snapshot?: DopaSnapshot | null; // 消したものの写し（remove のとき。左から崩れて、グリッターになって舞う）
  press?: PressKind; // 押したボタンの光り方（press のとき）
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

// 消える前の見た目を写し取る（複製に、計算済みのスタイルを書き込んで、元の場所に重ねられるようにする）。
// 消える演出に使う。D.P.G.K.モードがオフ（誰も聞いていない）なら何もしない
export type DopaSnapshot = { element: HTMLElement; rect: DOMRect };
export function snapshotForDopa(source: Element | null | undefined): DopaSnapshot | null {
  if (!(source instanceof HTMLElement) || burstListeners.size === 0) return null;
  const rect = source.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  const clone = source.cloneNode(true) as HTMLElement;
  const copy = (from: Element, to: Element) => {
    const style = getComputedStyle(from);
    (to as HTMLElement | SVGElement).style.cssText = Array.from(style, (name) => `${name}:${style.getPropertyValue(name)}`).join(";");
    to.removeAttribute("id");
    for (let i = 0; i < from.children.length && i < to.children.length; i += 1) copy(from.children[i], to.children[i]);
  };
  copy(source, clone);
  clone.setAttribute("aria-hidden", "true");
  Object.assign(clone.style, {
    position: "fixed", left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px`,
    margin: "0", zIndex: "87", pointerEvents: "none", transform: "none", animation: "none", transition: "none",
  });
  return { element: clone, rect };
}

// 画面を移ったときの向き（1 は進む、-1 は戻る）を知らせる口
let navDirection = 1;
const navListeners = new Set<(direction: number) => void>();
export function noteDopaNav(direction: number): void {
  navDirection = direction;
  navListeners.forEach((listener) => listener(direction));
}
export const lastDopaNav = () => navDirection;
export function subscribeDopaNav(listener: (direction: number) => void): () => void {
  navListeners.add(listener);
  return () => {
    navListeners.delete(listener);
  };
}
