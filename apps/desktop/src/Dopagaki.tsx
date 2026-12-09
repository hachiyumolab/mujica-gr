import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { CSSProperties } from "react";
import { cachedProfile, loadAudioProfile, profileRetryAt, profileSettled, type AudioProfile } from "./player/audioProfile";
import { usePlayer } from "./player/PlayerContext";
import { addSpectrumAt } from "./player/spectrum";
import { publishDopaFrame, silentFrame } from "./dopagakiBus";
import { effectSource } from "./library/savingStream";
import { mixPressKind, normalizeIntensity, pressKindOf, MAX_DOPAGAKI_INTENSITY, MIN_DOPAGAKI_INTENSITY } from "./dopagakiSpace";
import "./Dopagaki.css";
import { burstDopaGlitter, lastDopaNav } from "./dopagakiBus";
import { deckLevel } from "./player/djfxGraph";
import { appHidden, watchAppVisibility } from "./appVisibility";

const KEY = "mujica.dopagaki";
const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";
const CHARGE_SECONDS = 0.7; // 盛り上がりの入りの、この秒数前から溜める
const DEFAULT_INTENSITY = 65;
const EXIT_MS = 360; // フェードを終えてから描画を外す
export { MAX_DOPAGAKI_INTENSITY, MIN_DOPAGAKI_INTENSITY };

type DopagakiPreferences = { enabled: boolean; intensity: number };
const listeners = new Set<() => void>();

function loadPreferences(): DopagakiPreferences {
  const fallback = { enabled: false, intensity: DEFAULT_INTENSITY };
  try {
    const saved = localStorage.getItem(KEY);
    // 以前の3段階は近い強さに引き継ぐ。
    if (saved === "normal") return { enabled: true, intensity: 35 };
    if (saved === "extra") return { enabled: true, intensity: 100 };
    const parsed = JSON.parse(saved ?? "null") as Partial<DopagakiPreferences> | null;
    if (typeof parsed?.enabled === "boolean" && typeof parsed.intensity === "number") {
      return { enabled: parsed.enabled, intensity: normalizeIntensity(parsed.intensity) };
    }
  } catch {
    // 保存値が読めなければ、初回と同じ設定で開く。
  }
  return fallback;
}

let preferences = loadPreferences();
let exitTimer: number | undefined;
export function saveDopagaki(next: DopagakiPreferences) {
  if (next.enabled) {
    window.clearTimeout(exitTimer);
    exitTimer = undefined;
  } else if (preferences.enabled && !window.matchMedia(REDUCED_MOTION).matches) {
    exitTimer = window.setTimeout(() => {
      exitTimer = undefined;
      listeners.forEach((listener) => listener());
    }, EXIT_MS);
  }
  preferences = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // 保存できなくても現在の画面には反映する。
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useDopagaki() {
  return useSyncExternalStore(subscribe, () => preferences);
}

// 見た目を切り替える側は、強さのスライダーを動かすたびに描き直さなくてよい。
export function useDopagakiEnabled() {
  return useSyncExternalStore(subscribe, () => preferences.enabled);
}

export function useDopagakiExiting() {
  return useSyncExternalStore(subscribe, () => exitTimer !== undefined);
}

function addEffect(layer: HTMLElement, className: string, styles: Record<string, string> = {}) {
  // 連打やドラッグ中も、残像が増え続けないようにする。
  if (layer.childElementCount >= 84) return;
  const effect = document.createElement("span");
  effect.className = className;
  for (const [name, value] of Object.entries(styles)) effect.style.setProperty(name, value);
  effect.addEventListener("animationend", () => effect.remove(), { once: true });
  layer.append(effect);
}

function atPoint(x: number, y: number) {
  return { left: `${x}px`, top: `${y}px` };
}

function windowVisible() {
  // フォーカスを失っただけでは止めず、アプリ自体が隠れた時（最小化・ほかの仮想デスクトップを含む）だけ休止する。
  return !appHidden();
}

// OS の「視差効果を減らす」がオンかどうか（切り替えにも追従する）
function useReducedMotion() {
  const [reduced, setReduced] = useState(() => window.matchMedia(REDUCED_MOTION).matches);
  useEffect(() => {
    const media = window.matchMedia(REDUCED_MOTION);
    const update = () => setReduced(media.matches);
    media.addEventListener("change", update);
    update();
    return () => media.removeEventListener("change", update);
  }, []);
  return reduced;
}

// 演出を出してよいか（オンで、視差効果を減らす設定でない）
export function useDopagakiActive() {
  const enabled = useDopagakiEnabled();
  const exiting = useDopagakiExiting();
  const reduced = useReducedMotion();
  return (enabled || exiting) && !reduced;
}

export function DopagakiEffects({ page, nowOpen }: { page: object; nowOpen: boolean }) {
  const { intensity } = useDopagaki();
  const { current, isPlaying } = usePlayer();
  const layerRef = useRef<HTMLDivElement>(null);
  const strength = useRef(intensity / 100);
  strength.current = intensity / 100;
  const active = useDopagakiActive();
  const trackId = current?.id;
  const previous = useRef({ page, nowOpen, trackId });

  useEffect(() => {
    const layer = layerRef.current;
    if (!active || !layer) return;
    const effects = layer;
    const mixRims = new Map<HTMLElement, number>();
    function celebrateMix(option: HTMLElement, surface: HTMLElement) {
      const kind = mixPressKind(option.getAttribute("data-mix"));
      if (!kind || !windowVisible()) return;
      burstDopaGlitter({ kind: "press", press: kind, row: surface });
      const rim = kind === "mix-off" ? "dopa-unmixing" : kind === "automix" ? "dopa-mixing" : "dopa-remixing";
      window.clearTimeout(mixRims.get(surface));
      surface.classList.remove("dopa-mixing", "dopa-unmixing", "dopa-remixing");
      void surface.offsetWidth;
      surface.classList.add(rim);
      mixRims.set(surface, window.setTimeout(() => {
        surface.classList.remove(rim);
        mixRims.delete(surface);
      }, 950));
    }

    // ラジオの change を拾うと、ラベルのクリックでも矢印キーでも一度だけ光る。
    function change(event: Event) {
      const input = event.target;
      if (!(input instanceof HTMLInputElement) || input.type !== "radio" || !input.checked) return;
      const option = input.closest<HTMLElement>('label[data-dopa="automix"][data-mix]');
      const surface = input.nextElementSibling;
      if (option && surface instanceof HTMLElement) celebrateMix(option, surface);
    }

    function click(event: MouseEvent) {
      const target = event.target instanceof Element ? event.target : null;
      const mixer = target?.closest<HTMLElement>('[data-dopa="automix"][data-mix]');
      if (mixer) {
        if (mixer instanceof HTMLButtonElement && !mixer.disabled && mixer.getAttribute("aria-pressed") !== "true") {
          celebrateMix(mixer, mixer);
        }
        return;
      }
      const button = target?.closest("button, a, [role=button], [role=menuitem], [role=tab]");
      if (!button || button.matches(':disabled, [aria-disabled="true"]') || !windowVisible()) return;
      const box = button.getBoundingClientRect();
      const x = event.detail === 0 ? box.left + box.width / 2 : event.clientX;
      const y = event.detail === 0 ? box.top + box.height / 2 : event.clientY;
      const point = atPoint(x, y);
      const power = strength.current;
      if (event.detail === 0) bounce(button); // キーボードで押したときも、沈んで戻る
      // 再生・曲送り・シャッフル・リピート・削除は、それぞれの形で光る（描くのは DopagakiTrail）
      const kind = pressKindOf(button.getAttribute("data-dopa") ?? button.getAttribute("aria-label") ?? button.textContent ?? "");
      if (kind !== "default") {
        // シャッフル・お気に入り・スターは、オンとオフで形を変える。ここは切り替わる前に呼ばれるので、押された状態ならオフになる
        const toggled = button.getAttribute("aria-pressed") === "true";
        const press = toggled && kind === "shuffle" ? "shuffle-off"
          : toggled && kind === "like" ? "like-off"
            : toggled && kind === "star" ? "star-off" : kind;
        burstDopaGlitter({ kind: "press", press, x, y, row: button });
        return;
      }
      addEffect(effects, "dopa-ring", point);
      addEffect(effects, "dopa-ring dopa-ring-echo", point);
      const rays = 3 + Math.round(power * 8);
      for (let i = 0; i < rays; i += 1) {
        const angle = (i + Math.random() * 0.65) / rays * 2 * Math.PI;
        const distance = (16 + 68 * power) * (0.65 + Math.random() * 0.4);
        addEffect(effects, "dopa-spark", {
          ...point,
          "--dx": `${Math.cos(angle) * distance}px`,
          "--dy": `${Math.sin(angle) * distance}px`,
          "--angle": `${angle}rad`,
          "--ray-color": `var(--fx-${i % 3 + 1})`,
        });
      }
    }
    // 押した瞬間に沈み、離すと弾んで戻る。大きいボタンほど沈みを浅くする（transform は使わず scale で、元の位置合わせを崩さない）
    const sinking = new WeakMap<Element, Animation>();
    function depthOf(button: Element) {
      const box = button.getBoundingClientRect();
      // 小さいボタンは 8%（100 以上は 12%）まで、大きいボタンは 6px ぶんだけ沈む
      return Math.min(0.08 + (strength.current >= 1 ? 0.04 : 0), 6 / Math.max(24, box.width, box.height)) * (0.6 + 0.4 * Math.min(1, strength.current));
    }
    function pressable(target: EventTarget | null) {
      const button = target instanceof Element ? target.closest("button, a, [role=button], [role=menuitem], [role=tab]") : null;
      return button && !button.matches(':disabled, [aria-disabled="true"]') ? button : null;
    }
    function bounce(button: Element) {
      sinking.get(button)?.cancel();
      sinking.delete(button);
      const depth = depthOf(button);
      button.animate(
        [{ scale: `${1 - depth}` }, { scale: `${1 + depth * 0.45}`, offset: 0.45 }, { scale: `${1 - depth * 0.1}`, offset: 0.75 }, { scale: "1" }],
        { duration: 340, easing: "ease-out" },
      );
    }
    function sink(event: PointerEvent) {
      const button = pressable(event.target);
      if (!button || event.button !== 0 || !windowVisible()) return;
      sinking.get(button)?.cancel();
      sinking.set(button, button.animate([{ scale: "1" }, { scale: `${1 - depthOf(button)}` }], { duration: 90, easing: "ease-out", fill: "forwards" }));
      const up = () => {
        window.removeEventListener("pointerup", up, true);
        window.removeEventListener("pointercancel", up, true);
        bounce(button);
      };
      window.addEventListener("pointerup", up, true);
      window.addEventListener("pointercancel", up, true);
    }
    document.addEventListener("pointerdown", sink, true);
    document.addEventListener("click", click, true);
    document.addEventListener("change", change, true);
    return () => {
      document.removeEventListener("click", click, true);
      document.removeEventListener("change", change, true);
      for (const [surface, timer] of mixRims) {
        window.clearTimeout(timer);
        surface.classList.remove("dopa-mixing", "dopa-unmixing", "dopa-remixing");
      }
      document.removeEventListener("pointerdown", sink, true);
    };
  }, [active]);

  useEffect(() => {
    const before = previous.current;
    previous.current = { page, nowOpen, trackId };
    const layer = layerRef.current;
    if (!active || !layer || !windowVisible()) return;
    if (nowOpen && !before.nowOpen) addEffect(layer, "dopa-spotlight");
    else if (trackId && before.trackId !== trackId) addEffect(layer, "dopa-sweep dopa-sweep-track");
    else if (before.page !== page) {
      // 画面の移動：光が進む向きへ走り、新しいページの内容が、その向きからすっと入ってくる
      const direction = lastDopaNav();
      addEffect(layer, direction < 0 ? "dopa-sweep dopa-sweep-back" : "dopa-sweep");
      const power = strength.current;
      const distance = (16 + 28 * Math.min(1, power)) * (power > 1 ? 1.6 : 1);
      document.querySelectorAll<HTMLElement>(".main > :is(.content-head, .content, .content-foot)").forEach((part, i) => {
        part.animate(
          [{ translate: `${direction * distance}px 0`, opacity: 0 }, { translate: "0 0", opacity: 1 }],
          { duration: 280 + i * 50, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" },
        );
      });
    } else if (before.nowOpen !== nowOpen) addEffect(layer, "dopa-sweep");
  }, [active, page, nowOpen, trackId]);

  useEffect(() => {
    const layer = layerRef.current;
    const app = layer?.parentElement;
    if (!active || !isPlaying || !layer || !app) return;
    const effects = layer;
    const shell = app;
    // 音を読み直す場合もオートミックスと同じ計測・待ち行列を使う。
    // 演出から audio の src、音量、出力経路は変更しない。
    const recent = new Map<string, AudioProfile | null>();
    const controller = new AbortController();
    let analyzing = false;
    let frame = 0;
    let sampledAt = 0;
    let lastPulse = -Infinity;
    let bassAverage = 0;
    let previousBass = 0;
    const lastTimes = new WeakMap<HTMLAudioElement, number>(); // 前の回に見た再生位置（盛り上がりの入りを通り過ぎたかを見る）

    function render(time: number) {
      // 隠れた合図を取りこぼしても、隠れている間は回し続けない
      if (!windowVisible()) {
        frame = 0;
        clearLevels();
        return;
      }
      frame = window.requestAnimationFrame(render);
      if (time - sampledAt < 42) return;
      sampledAt = time;
      let energy = 0;
      let bass = 0;
      const frameData = silentFrame(time);
      let volumes = 0;
      for (const deck of document.querySelectorAll<HTMLAudioElement>("audio[data-player-deck]")) {
        const src = deck.currentSrc;
        if (!src || deck.paused || deck.ended || deck.muted || deckLevel(deck) === 0 || deck.readyState < 2) continue;
        const source = effectSource(src); // 節約の再生では、計測用の小さい音声
        const profile = cachedProfile(source) ?? recent.get(src);
        if (profile) {
          const { stepSeconds, level, bass: low, spectrum, drive } = profile.motion;
          frameData.drive += drive * deckLevel(deck);
          volumes += deckLevel(deck);
          // 盛り上がりの入り：通り過ぎた瞬間に放ち、近づいている間は溜める（シークで飛び越えたときは数えない）
          const before = lastTimes.get(deck);
          const position = deck.currentTime;
          lastTimes.set(deck, position);
          for (const impact of profile.motion.impacts) {
            const ahead = impact.time - position;
            if (before !== undefined && impact.time > before && ahead <= 0 && position - before < 1) {
              frameData.impact = Math.max(frameData.impact, impact.strength * deckLevel(deck));
            } else if (ahead > 0 && ahead < CHARGE_SECONDS) {
              frameData.charge = Math.max(frameData.charge, (1 - ahead / CHARGE_SECONDS) * impact.strength * deckLevel(deck));
            }
          }
          addSpectrumAt(spectrum, stepSeconds, deck.currentTime, deckLevel(deck), frameData.bands);
          const index = Math.floor(deck.currentTime / stepSeconds);
          energy += (level[index] ?? 0) * deckLevel(deck);
          bass += (low[index] ?? 0) * deckLevel(deck);
        } else if (!recent.has(src) && !analyzing && Number.isFinite(deck.duration) && profileRetryAt(source) <= Date.now()) {
          analyzing = true;
          void loadAudioProfile(source, deck.duration, controller.signal).then((result) => {
            if (controller.signal.aborted) return;
            // 通信の失敗で読めなかったときは覚えない（待ち時間が過ぎたら、この描画ループがもう一度読みにいく）
            if (result === null && !profileSettled(source)) return;
            if (recent.size >= 6) {
              const oldest = recent.keys().next().value;
              if (oldest !== undefined) recent.delete(oldest);
            }
            recent.set(src, result);
          }).finally(() => { analyzing = false; });
        }
      }
      if (volumes > 0) frameData.drive /= volumes; // 曲が重なっているときは、音量の割合で混ぜる
      const power = strength.current;
      shell.style.setProperty("--dopa-energy", String(Math.min(1, energy * (0.45 + 1.65 * power))));
      shell.style.setProperty("--dopa-bass", String(Math.min(1, bass * (0.4 + 1.7 * power))));
      // 低音が直前より立ち上がったときだけ光の輪を出す。連続した強い明滅は避ける（拍と拍は 0.39 秒以上あける）。
      // 感度は強さに合わせる：強くするほど、ちょっとした「ズンッ」でも拍として拾う
      // （強さ 35 で、低音 0.1・平均の 1.25 倍・立ち上がり 0.045。100 で 0.05・1.1 倍・0.02）
      const sense = Math.min(1, Math.max(0, (power - 0.35) / 0.65)); // 強さ 35〜100 を 0〜1 に（限界突破は 1 のまま）
      const floor = 0.1 - 0.05 * sense;
      const above = 1.25 - 0.15 * sense;
      const rise = 0.045 - 0.025 * sense;
      if (bass > floor && bass > bassAverage * above &&
          bass - previousBass > rise && time - lastPulse >= 390) {
        lastPulse = time;
        frameData.beat = true;
        frameData.kick = Math.min(1, (bass - previousBass) / 0.3);
        addEffect(effects, "dopa-bass-wave");
      }
      publishDopaFrame(frameData);
      bassAverage += (bass - bassAverage) * 0.14;
      previousBass = bass;
    }
    function clearLevels() {
      shell.style.removeProperty("--dopa-energy");
      shell.style.removeProperty("--dopa-bass");
      publishDopaFrame(silentFrame(performance.now()));
    }
    function syncVisibility() {
      window.cancelAnimationFrame(frame);
      if (windowVisible()) frame = window.requestAnimationFrame(render);
      else clearLevels();
    }
    const stopWatching = watchAppVisibility(syncVisibility);
    window.addEventListener("focus", syncVisibility);
    window.addEventListener("blur", syncVisibility);
    syncVisibility();
    return () => {
      controller.abort();
      window.cancelAnimationFrame(frame);
      stopWatching();
      window.removeEventListener("focus", syncVisibility);
      window.removeEventListener("blur", syncVisibility);
      clearLevels();
    };
  }, [active, isPlaying]);

  if (!active) return null;
  return (
    <div className="dopa-layer" data-dopa-strength={intensity} ref={layerRef}
      style={{ "--dopa-strength": intensity / 100 } as CSSProperties} aria-hidden="true">
      <div className="dopa-ambient" />
      <div className="dopa-floor" />
    </div>
  );
}
