// DJ の技専用の再生器（<audio>）を AudioWorklet に通す。Web Audio に接続した再生器は
// 元の出力に戻せず、CORS で読めない音は無音になる。通常再生用の再生器とは分けて使う。
//
// 通したあとは、再生器の音量（volume）は 1 のままにして、音量は作業場所で掛ける（setDeckVolume）。
import workletUrl from "./djfx.worklet.ts?worker&url";
import type { FxCommand, FxReport, FxTimeline } from "./djfxEngine";
import { createServerProbe } from "./djfxCors";
import { loadBaseUrl } from "../qiDrive/settings";
import { attachAudioContext } from "./audioOutput";

const SERVER_AUDIO = /^(https?:\/\/[^/?#]+)\/api\/v1\/library\/tracks\/[^/?#]+\/audio(?:[?#]|$)/;
const LOCAL_FILE = /^(?:asset:\/\/localhost|https?:\/\/asset\.localhost)\//;
const MAX_LATENCY = 0.15;
const RESUME_WAIT_MS = 300;
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

type Graph = { context: AudioContext; node: AudioWorkletNode };

let decks: HTMLAudioElement[] = [];
let graph: Graph | null = null;
let building = false;
let wanted = false;
const levels = new WeakMap<HTMLAudioElement, number>(); // 最後に決めた音量（通したあとは、再生器の volume は 1 のまま）
const corsLoad = new WeakMap<HTMLAudioElement, boolean>(); // 今読み込んでいる音を、CORS で読んでいるか
// サーバーごとの、CORS で読めるか。確かめは自動で、「読めない」も一定の時間がたてば自動で確かめ直す（djfxCors.ts）
const probe = createServerProbe((server) =>
  fetch(`${server}/api/v1/health`, { mode: "cors", cache: "no-store" }).then((response) => response.ok));
const arrivals: number[] = [];
let latency = 0; // 再生器の時刻と、作業場所に音が届く時刻のずれ（測って直す）

/** 音の場所が、CORS で読めるか。サーバーなら、確かめ終わるまで null */
export function corsCapable(src: string): boolean | null {
  if (!src || src.startsWith("blob:") || LOCAL_FILE.test(src)) return true;
  try {
    if (new URL(src, location.href).origin === location.origin) return true;
  } catch {
    return false;
  }
  const server = SERVER_AUDIO.exec(src)?.[1];
  if (!server) return false;
  return probe.status(server);
}

/** 再生器に音を読み込ませる直前に呼ぶ。CORS で読める場所なら、CORS で読む */
export function prepareSource(deck: HTMLAudioElement, src: string): void {
  const capable = decks.includes(deck) && (SERVER_AUDIO.test(src) || LOCAL_FILE.test(src));
  deck.crossOrigin = capable ? "anonymous" : null;
}

/** 音を読み込む前に、DJ の技専用の再生器へ渡せるかを決める。CORS の確認中は通常再生する。 */
export function canUseFxSource(src: string): boolean {
  return wanted && corsCapable(src) === true;
}

/** DJ の技専用の再生器を登録する */
export function registerDecks(first: HTMLAudioElement, second: HTMLAudioElement): void {
  if (decks.includes(first) && decks.includes(second)) return;
  if (graph) {
    void graph.context.close().catch(() => {});
    graph = null;
  }
  decks = [first, second];
  for (const deck of decks) {
    deck.addEventListener("loadstart", () => {
      const src = deck.getAttribute("src") ?? "";
      const crossOrigin = deck.crossOrigin === "anonymous";
      corsLoad.set(deck, crossOrigin || (corsCapable(src) === true && !SERVER_AUDIO.test(src) && !LOCAL_FILE.test(src)));
      void route();
    });
    // 作業場所が止まっていたら、再生のたびに動かし直す（OS の音の都合で止まることがある）
    deck.addEventListener("play", () => {
      if (graph && graph.context.state !== "running") void graph.context.resume().catch(() => {});
      void route();
    });
  }
  void route();
}

/** Dpgk-Remix を選んでいるか。選んだら、通せる時になったら通す */
export function wantFx(on: boolean): void {
  wanted = on;
  if (on) {
    // 曲を読み込む前に、接続先のサーバーを確かめておく（確かめ終わる前に読み込んだ 1 曲目は、CORS で読めず、技の対象から外れてしまうため）
    const base = loadBaseUrl().trim().replace(/\/+$/, "");
    if (/^https?:\/\//.test(base)) probe.status(base);
    for (const deck of decks) corsCapable(deck.getAttribute("src") ?? "");
    void route();
  }
}

// 2 つの再生器を作業場所に通す。通してよい条件がそろうまでは、何もしない
async function route(): Promise<void> {
  if (graph || building || !wanted || decks.length !== 2) return;
  if (typeof AudioContext === "undefined" || typeof AudioWorkletNode === "undefined") return;
  // どちらの再生器も、空か、CORS で読んだ音を持っていること
  const pair = decks;
  const sourcesReady = () => pair.every((deck) => !deck.getAttribute("src") || corsLoad.get(deck) === true);
  if (!sourcesReady()) return;
  building = true;
  let context: AudioContext | undefined;
  try {
    const fxContext = new AudioContext({ latencyHint: "playback" });
    context = fxContext;
    // 再生の操作の直後（ここに来るのと同じ流れ）に動かし始める。部品の読み込みを待ってからだと、操作のきっかけが切れることがある
    const resumed = context.state === "running" ? Promise.resolve() : context.resume().catch(() => {});
    await context.audioWorklet.addModule(workletUrl);
    // 選んでいる出力先（スピーカー・USB オーディオなど）に、作業場所の音も出す
    await attachAudioContext(fxContext);
    // 操作のきっかけが無いと、動かす（resume）の返事がずっと来ないことがある。少し待って、だめなら次の再生のときにやり直す
    if (context.state !== "running") await Promise.race([resumed, wait(RESUME_WAIT_MS)]);
    // 動いていない作業場所に通すと、音が出なくなる。動かせなければ、通さず次の機会に
    if (context.state !== "running" || !wanted || decks !== pair || !sourcesReady()) return;
    const node = new AudioWorkletNode(context, "mujica-djfx", { numberOfInputs: 2, numberOfOutputs: 1, outputChannelCount: [2] });
    node.port.onmessage = (event: MessageEvent<FxReport>) => noteReport(event.data);
    node.connect(context.destination);
    pair.forEach((deck, index) => {
      const level = levels.get(deck) ?? deck.volume;
      node.port.postMessage({ type: "volume", deck: index, value: level } satisfies FxCommand);
      fxContext.createMediaElementSource(deck).connect(node, 0, index);
      deck.volume = 1;
    });
    graph = { context, node };
    fxContext.addEventListener("statechange", () => {
      if (graph?.context === fxContext && fxContext.state !== "running" && pair.some((deck) => !deck.paused)) {
        void fxContext.resume().catch(() => {});
      }
    });
  } catch {
    // 作業場所が作れない環境では、今までどおり再生器だけで鳴らす
  } finally {
    if (context && graph?.context !== context) void context.close().catch(() => {});
    building = false;
  }
}

function send(command: FxCommand): void {
  graph?.node.port.postMessage(command);
}

// 次の曲が届いた遅れを集めて、切り替えの瞬間の時刻を直す
function noteReport(report: FxReport): void {
  if (report.type !== "arrival") return;
  arrivals.unshift(latency + report.late);
  arrivals.length = Math.min(arrivals.length, 5);
  const sorted = [...arrivals].sort((a, b) => a - b);
  latency = Math.max(0, Math.min(MAX_LATENCY, sorted[Math.floor(sorted.length / 2)]));
}

/** DJ の技を掛けられる状態か */
export function fxReady(from: HTMLAudioElement, to: HTMLAudioElement): boolean {
  return !!graph && graph.context.state === "running" && decks.includes(from) && decks.includes(to);
}

/** 再生器の音量を決める。作業場所に通していれば作業場所で、そうでなければ再生器で掛ける */
export function setDeckVolume(deck: HTMLAudioElement, value: number): void {
  levels.set(deck, value);
  const index = decks.indexOf(deck);
  if (graph && index >= 0) send({ type: "volume", deck: index, value });
  else deck.volume = value;
}

/** 再生器の今の音量（作業場所に通していても、決めた値を返す） */
export function deckLevel(deck: HTMLAudioElement): number {
  return graph && decks.includes(deck) ? levels.get(deck) ?? 0 : deck.volume;
}

/** 技を始める。switchIn は、今から切り替えの瞬間までの秒 */
export function startFx(timeline: FxTimeline, from: HTMLAudioElement, to: HTMLAudioElement, switchIn: number): boolean {
  const f = decks.indexOf(from);
  const t = decks.indexOf(to);
  if (!graph || f < 0 || t < 0 || f === t) return false;
  const { context } = graph;
  const switchFrame = Math.round((context.currentTime + switchIn + latency) * context.sampleRate);
  send({ type: "start", timeline, from: f, to: t, switchFrame });
  return true;
}

/** 技を途中でやめる（一時停止・シーク・曲の選び直し） */
export function cancelFx(): void {
  send({ type: "cancel" });
}
