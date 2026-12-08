// 音の出力先（スピーカー・イヤホン・USB オーディオなど）を、アプリの中で選ぶ。デスクトップ版だけ。
// スマホは OS の出力の切り替え（コントロールセンターなど）に任せるので、ここでは扱わない。
//
// 選んだ先は、再生器（<audio>）すべてと、DJ の技の作業場所（AudioContext）の両方に当てる。
// どちらかしか切り替えられない環境では、音が別々の機器から出てしまうので、選べるようにしない。
// 選んだ機器が抜けたら、OS の既定の出力で鳴らし、挿し直したら選んだ機器に戻す（選んだことは覚えたまま）。
import { isTauri } from "@tauri-apps/api/core";

const KEY = "mujica.audioOutput";

export type AudioOutput = { id: string; label: string };
type Saved = AudioOutput | null; // null は「OS の設定に従う」

type SinkTarget = { setSinkId(id: string): Promise<void> };
const hasSink = (proto: object | undefined) => !!proto && typeof (proto as Partial<SinkTarget>).setSinkId === "function";

/** このアプリで出力先を選べるか（デスクトップ版で、再生器と作業場所の両方を切り替えられるとき） */
export function outputSelectable(): boolean {
  return isTauri()
    && typeof navigator.mediaDevices?.enumerateDevices === "function"
    && hasSink(globalThis.HTMLMediaElement?.prototype)
    && hasSink(globalThis.AudioContext?.prototype);
}

function load(): Saved {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<AudioOutput> | null;
    return typeof value?.id === "string" && typeof value.label === "string" ? { id: value.id, label: value.label } : null;
  } catch {
    return null;
  }
}

let chosen: Saved = load();
let present = true; // 選んだ機器が、今つながっているか
const contexts = new Set<AudioContext>();
const listeners = new Set<() => void>();

/** 選んでいる出力先（null は OS の設定に従う） */
export function chosenOutput(): Saved {
  return chosen;
}

/** 選んだ機器が今つながっているか（つながっていなければ、OS の既定の出力で鳴っている） */
export function chosenPresent(): boolean {
  return present;
}

export function watchAudioOutput(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** 出力先の一覧。名前が読めないときは label が空になる（unlockOutputNames で読めるようにする） */
export async function listOutputs(): Promise<AudioOutput[]> {
  const devices = await navigator.mediaDevices.enumerateDevices();
  // 「既定」と「通信用の既定」は、OS の設定に従う項目と同じなので並べない
  return devices
    .filter((device) => device.kind === "audiooutput" && device.deviceId && device.deviceId !== "default" && device.deviceId !== "communications")
    .map((device) => ({ id: device.deviceId, label: device.label }));
}

/**
 * 機器の名前を読めるようにする。ブラウザーの部品は、音の入力の許可が無いと機器の名前を教えないので、
 * 一度だけ許可を求めて、すぐに止める（録音はしない）。許可されなければ false
 */
export async function unlockOutputNames(): Promise<boolean> {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((track) => track.stop());
    return true;
  } catch {
    return false;
  }
}

// 今鳴らす先の id（空なら OS の既定）
async function targetId(): Promise<string> {
  if (!chosen) {
    present = true;
    return "";
  }
  const outputs = await listOutputs().catch(() => [] as AudioOutput[]);
  // id は端末ごとに変わらないが、念のため名前でも探す（機器を挿し直して id が変わる環境がある）
  const match = outputs.find((output) => output.id === chosen?.id) ?? outputs.find((output) => !!output.label && output.label === chosen?.label);
  present = !!match;
  return match?.id ?? "";
}

async function setSink(target: SinkTarget, id: string): Promise<void> {
  try {
    await target.setSinkId(id);
  } catch {
    // 切り替えられない（機器が消えた直後など）。次のきっかけで当て直す
  }
}

function decks(): HTMLMediaElement[] {
  return [...document.querySelectorAll<HTMLMediaElement>("audio[data-player-deck]")];
}

let applying: Promise<void> = Promise.resolve();

/** 今の選択を、再生器と作業場所のすべてに当てる */
export function applyAudioOutput(): Promise<void> {
  if (!outputSelectable()) return Promise.resolve();
  applying = applying.then(async () => {
    const id = await targetId();
    await Promise.all([
      ...decks().map((deck) => setSink(deck as unknown as SinkTarget, id)),
      ...[...contexts].map((context) => setSink(context as unknown as SinkTarget, id)),
    ]);
    listeners.forEach((listener) => listener());
  });
  return applying;
}

/** 出力先を選ぶ（null で OS の設定に従う） */
export function chooseAudioOutput(output: Saved): Promise<void> {
  chosen = output;
  try {
    if (output) localStorage.setItem(KEY, JSON.stringify(output));
    else localStorage.removeItem(KEY);
  } catch {
    // 保存できなくても、今の再生には当てる
  }
  return applyAudioOutput();
}

/** DJ の技の作業場所を登録し、今の出力先を当てる（閉じたら自動で外す） */
export async function attachAudioContext(context: AudioContext): Promise<void> {
  if (!outputSelectable()) return;
  contexts.add(context);
  context.addEventListener("statechange", () => {
    if (context.state === "closed") contexts.delete(context);
  });
  const id = await targetId();
  await setSink(context as unknown as SinkTarget, id);
}

// 機器の抜き差しで、当て直す（抜けたら既定へ、戻ったら選んだ機器へ）
if (outputSelectable()) {
  navigator.mediaDevices.addEventListener("devicechange", () => void applyAudioOutput());
}
