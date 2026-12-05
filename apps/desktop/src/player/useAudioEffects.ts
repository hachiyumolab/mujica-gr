import { useCallback, useEffect, useRef } from "react";
import type { RefObject } from "react";
import type { QueueItem } from "./PlayerContext";
import type { PlaybackPreferences } from "./playbackPreferences";
import { SEEK_FADE_MIN, cachedProfile, crossfadeVolumes, fadeAfterSeek, leadChanged, loadAudioProfile, normalizedVolume, planCrossfade, type AudioProfile } from "./audioProfile";
import { planRemix, type RemixPlan, type RemixSide } from "./remix";

// Dpgk-Remix：つなぐ位置の、この秒数前になったら、ぴったりの時刻に始める予約をする（再生位置の知らせは 1 秒に数回しか来ないため）
const REMIX_LEAD_SECONDS = 1.2;
// 重ね始めて少したってから、一度だけ拍のずれを直す（再生を始めるまでの遅れの分）
const REMIX_NUDGE_AFTER_SECONDS = 0.15;
const REMIX_NUDGE_SECONDS = 0.015; // これより小さいずれは直さない
// 再生位置を動かした先が、Dpgk-Remix のつなぐ位置のこの秒数前より後ろなら、拍ではつながない（動かした直後に切り替わらないように）
const REMIX_SEEK_CLEARANCE = 3;
const HANDOFF_FADE_MS = 700; // 表示を次の曲へ入れ替えるときの、ふわっとする長さ（index.css の mix-handoff と同じ）
// 手で「次の曲」へ進むときに重ねる長さ。自動のつなぎ（6〜10 秒）より短く、押した手応えを残す
export const SKIP_FADE_SECONDS = 2.5;

// 表示が次の曲に入れ替わったことを、画面全体に短いあいだ知らせる（ジャケットと曲名をふわっと出す）
let handoffTimer = 0;
function markHandoff() {
  const root = document.documentElement;
  window.clearTimeout(handoffTimer);
  root.dataset.mixHandoff = "";
  handoffTimer = window.setTimeout(() => delete root.dataset.mixHandoff, HANDOFF_FADE_MS);
}

const remixSide = (profile: AudioProfile): RemixSide => ({
  beat: profile.beat, headSilence: profile.headSilence, introSec: profile.introSec, outroSec: profile.outroSec, audibleSec: profile.audibleSec,
});

type Options = {
  active: RefObject<HTMLAudioElement | null>;
  first: RefObject<HTMLAudioElement | null>;
  second: RefObject<HTMLAudioElement | null>;
  current: QueueItem | null;
  currentSrc: string;
  next: QueueItem | null;
  preferences: PlaybackPreferences;
  volume: number;
};

type Prepared = { item: QueueItem; src: string; profile: AudioProfile; deck: HTMLAudioElement | null };
// 重ねている 1 回分。running：2 曲の音量を動かしている。promoted：画面の「再生中」が次の曲に切り替わった。
// wait：Dpgk-Remix の、始める時刻の予約。handoff：今すぐ「再生中」を次の曲に切り替える
type Mix = { from: HTMLAudioElement; to: HTMLAudioElement; timer: number; promoted: boolean; running?: boolean; wait?: number; handoff?: () => boolean };

export function releaseAudio(audio: HTMLAudioElement, keepUrl?: string) {
  const src = audio.getAttribute("src");
  audio.pause();
  if (!src) return;
  audio.removeAttribute("src");
  audio.load();
  if (src.startsWith("blob:") && src !== keepUrl) URL.revokeObjectURL(src);
}

export function useAudioEffects({ active, first, second, current, currentSrc, next, preferences, volume }: Options) {
  const measured = useRef<{ src: string; profile: AudioProfile } | null>(null);
  const prepared = useRef<Prepared | null>(null);
  const mix = useRef<Mix | null>(null);
  const seekMark = useRef<{ src: string; remaining: number } | null>(null); // 最後に再生位置を動かした曲と、そこから終わりまでの長さ
  const volumeRamp = useRef(0);
  const latest = useRef({ ...preferences, volume });
  latest.current = { ...preferences, volume };

  const volumeFor = useCallback((src: string, profile?: AudioProfile) => {
    const { volume: selected, normalize } = latest.current;
    if (!normalize) return selected;
    const known = profile ?? (measured.current?.src === src ? measured.current.profile : cachedProfile(src));
    return normalizedVolume(selected, known);
  }, []);

  const updateVolume = useCallback((smooth = false) => {
    window.clearInterval(volumeRamp.current);
    const audio = active.current;
    // 重ねている最中は、音量はつなぎの計算が毎回決めるので、ここでは触らない。
    // 予約しただけ（Dpgk-Remix の待ち時間など）のあいだは、鳴っている曲の音量を誰も動かしていないので、つまみの値をそのまま当てる
    if (!audio || mix.current?.running) return;
    const expected = volumeFor(audio.getAttribute("src") ?? "");
    if (!smooth) {
      audio.volume = expected;
      return;
    }
    if (Math.abs(expected - audio.volume) < 0.002) return;
    const begin = performance.now();
    const initial = audio.volume;
    volumeRamp.current = window.setInterval(() => {
      const progress = Math.min(1, (performance.now() - begin) / 200);
      audio.volume = initial + (expected - initial) * progress;
      if (progress === 1) window.clearInterval(volumeRamp.current);
    }, 20);
  }, [active, volumeFor]);

  const preloadPrepared = useCallback(() => {
    const candidate = prepared.current;
    if (!candidate || mix.current || candidate.deck) return;
    const deck = active.current === first.current ? second.current : first.current;
    if (!deck) return;
    releaseAudio(deck, candidate.src);
    candidate.deck = deck;
    deck.preload = "auto";
    deck.volume = 0;
    deck.src = candidate.src;
    deck.load();
  }, [active, first, second]);

  const resetMix = useCallback((preload = true) => {
    const job = mix.current;
    if (!job) return;
    mix.current = null;
    window.clearInterval(job.timer);
    window.clearTimeout(job.wait);
    if (job.promoted) {
      releaseAudio(job.from);
      updateVolume();
      if (preload) preloadPrepared();
    } else {
      job.to.pause();
      job.to.volume = 0;
      updateVolume(); // 予約のあいだに変えた音量を、鳴っている曲に当て直す
    }
  }, [preloadPrepared, updateVolume]);

  // 変更した音量をすぐつまみに追従させる。曲の計測結果で補正が入り始めるときだけ緩やかに反映する。
  useEffect(() => { updateVolume(); }, [volume, updateVolume]);
  useEffect(() => { updateVolume(true); }, [preferences.normalize, updateVolume]);
  useEffect(() => {
    if (!preferences.transition) resetMix();
  }, [preferences.transition, resetMix]);

  const { normalize, transition } = preferences;
  useEffect(() => {
    if (!current || !currentSrc || (!normalize && !transition)) return;
    const controller = new AbortController();
    void loadAudioProfile(currentSrc, current.durationSec, controller.signal).then((profile) => {
      if (!profile || controller.signal.aborted) return;
      measured.current = { src: currentSrc, profile };
      updateVolume(true);
    });
    return () => controller.abort();
  }, [current, currentSrc, normalize, transition, updateVolume]);

  useEffect(() => {
    if (!transition || !current || !next || next.id === current.id) return;
    const controller = new AbortController();
    const src = next.src();
    let candidate: Prepared | null = null;
    void loadAudioProfile(src, next.durationSec, controller.signal).then((profile) => {
      if (!profile || controller.signal.aborted) return;
      candidate = { item: next, src, profile, deck: null };
      prepared.current = candidate;
      preloadPrepared();
    });
    return () => {
      controller.abort();
      // すでに次の曲として採用した音声要素はそのまま流す。
      if (candidate?.deck && candidate.deck === active.current) return;
      if (candidate !== null && prepared.current === candidate) {
        prepared.current = null;
        if (mix.current?.to === candidate.deck) resetMix();
        if (candidate.deck) {
          releaseAudio(candidate.deck);
          return;
        }
      }
      if (src.startsWith("blob:")) URL.revokeObjectURL(src);
    };
  }, [active, current, next, transition, preloadPrepared, resetMix]);

  useEffect(() => {
    const firstDeck = first.current;
    const secondDeck = second.current;
    return () => {
      resetMix(false);
      window.clearInterval(volumeRamp.current);
      if (firstDeck) releaseAudio(firstDeck);
      if (secondDeck) releaseAudio(secondDeck);
    };
  }, [first, second, resetMix]);

  // 重ねている途中で、画面の「再生中」を次の曲に切り替える。切り替えられなければ（並びが変わったなど）、重ねるのをやめる
  const takeOver = useCallback((job: Mix, candidate: Prepared, profile: AudioProfile,
    promote: (deck: HTMLAudioElement, src: string) => boolean, onFailure?: () => void): boolean => {
    if (job.promoted) return true;
    if (!promote(job.to, candidate.src)) {
      resetMix();
      onFailure?.();
      return false;
    }
    job.promoted = true;
    prepared.current = null;
    measured.current = { src: candidate.src, profile };
    return true;
  }, [resetMix]);

  // Dpgk-Remix：前の曲が fromAt に来る瞬間に、次の曲を toAt から鳴らして重ねる（どちらも小節の頭）
  const startRemix = useCallback((remix: RemixPlan, from: HTMLAudioElement, to: HTMLAudioElement, candidate: Prepared,
    fromSrc: string, fromProfile: AudioProfile, promote: (deck: HTMLAudioElement, src: string) => boolean, onFailure?: () => void): boolean => {
    window.clearInterval(volumeRamp.current);
    const toProfile = candidate.profile;
    const job: Mix = { from, to, timer: 0, promoted: false };
    mix.current = job;
    to.volume = 0;
    to.currentTime = remix.toAt; // 先に位置を合わせて、読み込ませておく
    const delay = Math.max(0, ((remix.fromAt - from.currentTime) / (from.playbackRate || 1)) * 1000);
    job.wait = window.setTimeout(() => {
      if (mix.current !== job) return;
      if (!latest.current.transition || from.paused || from.seeking) {
        resetMix(); // 止めた・動かしたときは、つながない（再開すれば、オートミックスでつなぐ）
        return;
      }
      // 予約した時刻から少し遅れても、その分だけ次の曲を先へ進めて、拍をそろえる
      to.currentTime = Math.max(0, remix.toAt + (from.currentTime - remix.fromAt));
      void to.play().then(() => {
        if (mix.current !== job) return;
        if (!latest.current.transition || from.paused) {
          resetMix();
          onFailure?.();
          return;
        }
        job.running = true;
        job.handoff = () => takeOver(job, candidate, toProfile, promote, onFailure);
        const begin = performance.now();
        let nudged = remix.kind === "cut"; // 切り替えは短いので、直さない
        job.timer = window.setInterval(() => {
          const elapsed = (performance.now() - begin) / 1000;
          if (!nudged && elapsed >= REMIX_NUDGE_AFTER_SECONDS) {
            nudged = true;
            const error = (to.currentTime - remix.toAt) - (from.currentTime - remix.fromAt);
            if (Math.abs(error) > REMIX_NUDGE_SECONDS) to.currentTime -= error;
          }
          const progress = Math.min(1, elapsed / remix.seconds);
          const loudness = crossfadeVolumes(progress, 1, volumeFor(fromSrc, fromProfile), volumeFor(candidate.src, toProfile),
            fromProfile.peak, toProfile.peak, 1);
          from.volume = loudness.from;
          to.volume = loudness.to;
          if (!job.promoted && (progress === 1 || leadChanged(progress, 1, 1)) && !job.handoff?.()) return;
          if (progress === 1) resetMix();
        }, 20);
      }).catch(() => {
        if (mix.current !== job) return;
        resetMix();
        onFailure?.();
      });
    }, delay);
    return true;
  }, [resetMix, takeOver, volumeFor]);

  // 曲の終わりに向けた、自動のつなぎ（AutoMix・Dpgk-Remix）。手で「次の曲」へ進むときは startSkip
  const startCrossfade = useCallback((item: QueueItem,
    promote: (deck: HTMLAudioElement, src: string) => boolean): boolean => {
    const from = active.current;
    const candidate = prepared.current;
    const to = candidate?.deck;
    if (!latest.current.transition || mix.current || !from || from.paused || from.seeking || !to ||
        candidate.item !== item || to.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) return false;
    const fromSrc = from.getAttribute("src") ?? "";
    const fromProfile = measured.current?.src === fromSrc ? measured.current.profile : cachedProfile(fromSrc);
    if (!fromProfile || !Number.isFinite(from.duration) || !Number.isFinite(to.duration)) return false;
    const toProfile = candidate.profile;
    const mark = seekMark.current?.src === fromSrc ? seekMark.current : null;
    // Dpgk-Remix：拍を読んでつなげるなら、その位置で始める。位置を過ぎていたら（シークしたときなど）、オートミックスでつなぐ
    if (latest.current.remix) {
      const remix = planRemix(remixSide(fromProfile), remixSide(toProfile));
      const soughtPast = !!mark && !!remix && from.duration - mark.remaining > remix.fromAt - REMIX_SEEK_CLEARANCE;
      if (remix && !soughtPast && remix.toAt + remix.seconds < to.duration && from.currentTime <= remix.fromAt + 0.04) {
        if (from.currentTime < remix.fromAt - REMIX_LEAD_SECONDS) return false; // まだ早い
        return startRemix(remix, from, to, candidate, fromSrc, fromProfile, promote);
      }
    }
    const plan = planCrossfade(fromProfile, toProfile);
    const remaining = from.duration - from.currentTime;
    // 再生位置を動かして重なりの区間に入ったときは、短くする（短すぎるなら重ねず、曲の終わりで次へ進む）
    const fade = mark ? fadeAfterSeek(plan.fadeSeconds, plan.skipTail, mark.remaining) : plan.fadeSeconds;
    if (fade < SEEK_FADE_MIN && fade < plan.fadeSeconds || remaining > plan.skipTail + fade) return false;
    const start = Math.min(plan.skipHead, to.duration / 2);
    // きわめて短い素材は、重ねずに曲の終わりで次へ進む
    const seconds = Math.min(fade, remaining, (to.duration - start) / 2);
    if (seconds < 0.12) return false;
    const { shape, fromShape } = plan;
    window.clearInterval(volumeRamp.current);
    const job: Mix = { from, to, timer: 0, promoted: false };
    mix.current = job;
    to.volume = 0;
    to.currentTime = start;
    void to.play().then(() => {
      if (mix.current !== job) return;
      if (!latest.current.transition || from.paused) {
        resetMix();
        return;
      }
      job.running = true;
      // 画面の「再生中」は、音の主役が入れ替わるまで前の曲のまま
      job.handoff = () => {
        const done = takeOver(job, candidate, toProfile, promote);
        if (done) markHandoff();
        return done;
      };
      const begin = performance.now();
      job.timer = window.setInterval(() => {
        const progress = Math.min(1, (performance.now() - begin) / (seconds * 1000));
        const loudness = crossfadeVolumes(progress, shape, volumeFor(fromSrc, fromProfile),
          volumeFor(candidate.src, toProfile), fromProfile.peak, toProfile.peak, fromShape);
        from.volume = loudness.from;
        to.volume = loudness.to;
        if (!job.promoted && (progress === 1 || leadChanged(progress, shape, fromShape)) && !job.handoff?.()) return;
        if (progress === 1) {
          resetMix();
        }
      }, 20);
    }).catch(() => {
      if (mix.current !== job) return;
      resetMix();
    });
    return true;
  }, [active, resetMix, startRemix, takeOver, volumeFor]);

  // 手で「次の曲」へ進む：画面はすぐ次の曲にし、音は前の曲を下げながら次の曲を上げる。
  // 次の曲の先読みがまだでも、読み込めるまで前の曲を鳴らしておき、鳴り始めてから重ねる。
  // 重ねない（false）のは、つなぎがオフ・一時停止中・何も鳴っていないとき
  const startSkip = useCallback((item: QueueItem, promote: (deck: HTMLAudioElement, src: string) => boolean,
    onFailure: () => void): boolean => {
    if (!latest.current.transition || !active.current || active.current.paused || active.current.ended) return false;
    resetMix(false); // 重ねている途中なら終わらせる（連打したら、いま画面に出ている曲から次へ重ねる）
    const from = active.current;
    const to = from === first.current ? second.current : first.current;
    if (!from || from.paused || !from.getAttribute("src") || !to) return false;
    const candidate = prepared.current;
    const ready = candidate?.item === item && candidate.deck === to && to.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA
      ? candidate : null;
    const src = ready?.src ?? item.src();
    const profile = ready?.profile ?? cachedProfile(src);
    window.clearInterval(volumeRamp.current);
    if (!ready) {
      if (candidate?.deck === to) candidate.deck = null; // 先読みが使っていた再生器を、こちらで使う
      releaseAudio(to, src);
      to.preload = "auto";
      to.src = src;
    }
    const job: Mix = { from, to, timer: 0, promoted: false };
    mix.current = job;
    to.volume = 0;
    const start = profile ? Math.max(0, profile.headSilence - 0.05) : 0;
    to.currentTime = start;
    const fromSrc = from.getAttribute("src") ?? "";
    const fromLevel = from.volume;
    const playing = to.play();
    // 画面はすぐ次の曲にする（押した手応え）。切り替えられなければ、普通に読み込み直す
    if (!promote(to, src)) {
      resetMix(false);
      onFailure();
      return true;
    }
    job.promoted = true;
    job.running = true;
    prepared.current = null;
    measured.current = profile ? { src, profile } : null;
    markHandoff();
    void playing.then(() => {
      if (mix.current !== job) return;
      const seconds = Math.min(SKIP_FADE_SECONDS, Math.max(0.3, (from.duration || Infinity) - from.currentTime));
      const fromPeak = cachedProfile(fromSrc)?.peak ?? 0;
      const begin = performance.now();
      job.timer = window.setInterval(() => {
        const progress = Math.min(1, (performance.now() - begin) / (seconds * 1000));
        const toProfile = measured.current?.src === src ? measured.current.profile : undefined; // 重ねている途中で分析が終わることがある
        const loudness = crossfadeVolumes(progress, 1, fromLevel, volumeFor(src, toProfile), fromPeak, toProfile?.peak ?? 0, 1);
        from.volume = loudness.from;
        to.volume = loudness.to;
        if (progress === 1) resetMix();
      }, 20);
    }).catch(() => {
      if (mix.current !== job) return;
      resetMix(); // 前の曲を止める。次の曲が鳴らせない知らせは、再生器のエラーから出る
    });
    return true;
  }, [active, first, second, resetMix, volumeFor]);

  // 再生位置を動かした（シーク）ことを覚える。duration が分からないあいだは覚えない
  const noteSeek = useCallback((audio: HTMLAudioElement, position: number) => {
    const src = audio.getAttribute("src");
    seekMark.current = src && Number.isFinite(audio.duration) ? { src, remaining: audio.duration - position } : null;
  }, []);

  // 次の曲を重ねていて、画面はまだ前の曲のとき
  const mixPending = useCallback(() => !!mix.current?.running && !mix.current.promoted, []);

  // 画面が切り替わる前に、前の曲が終わってしまったとき（裏に回って計時が間引かれたなど）：今すぐ次の曲に切り替えて、重ねを終える
  const finishMix = useCallback((): boolean => {
    const job = mix.current;
    if (!job?.running || job.promoted || !job.handoff?.()) return false;
    resetMix();
    return true;
  }, [resetMix]);

  const setTrackVolume = useCallback((deck: HTMLAudioElement, src: string) => {
    seekMark.current = null; // 曲を読み込み直したら、前の位置の覚えは使わない
    window.clearInterval(volumeRamp.current);
    deck.volume = volumeFor(src);
  }, [volumeFor]);

  return { startCrossfade, startSkip, resetMix, setTrackVolume, noteSeek, mixPending, finishMix };
}
