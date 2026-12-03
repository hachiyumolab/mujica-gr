import { useCallback, useEffect, useRef } from "react";
import type { RefObject } from "react";
import type { QueueItem } from "./PlayerContext";
import type { PlaybackPreferences } from "./playbackPreferences";
import { cachedProfile, crossfadeVolumes, loadAudioProfile, normalizedVolume, planCrossfade, type AudioProfile } from "./audioProfile";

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
type Mix = { from: HTMLAudioElement; to: HTMLAudioElement; timer: number; promoted: boolean };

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
    if (!audio || mix.current) return;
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
    if (job.promoted) {
      releaseAudio(job.from);
      updateVolume();
      if (preload) preloadPrepared();
    } else {
      job.to.pause();
      job.to.volume = 0;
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

  const startCrossfade = useCallback((item: QueueItem, automatic: boolean,
    promote: (deck: HTMLAudioElement, src: string) => boolean, onFailure?: () => void): boolean => {
    const from = active.current;
    const candidate = prepared.current;
    const to = candidate?.deck;
    if (!latest.current.transition || mix.current || !from || from.paused || from.seeking || !to ||
        candidate.item !== item || to.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) return false;
    const fromSrc = from.getAttribute("src") ?? "";
    const fromProfile = measured.current?.src === fromSrc ? measured.current.profile : cachedProfile(fromSrc);
    if (!fromProfile || !Number.isFinite(from.duration) || !Number.isFinite(to.duration)) return false;
    const toProfile = candidate.profile;
    const plan = planCrossfade(fromProfile, toProfile, volumeFor(fromSrc, fromProfile), volumeFor(candidate.src, toProfile));
    const remaining = from.duration - from.currentTime;
    if (automatic && remaining > plan.skipTail + plan.fadeSeconds) return false;
    const start = automatic ? Math.min(plan.skipHead, to.duration / 2) : 0;
    // 同じ曲を手で選び直すときや、きわめて短い素材は普通に切り替える。
    const seconds = Math.min(automatic ? plan.fadeSeconds : 0.32, remaining, (to.duration - start) / 2);
    if (seconds < 0.12) return false;
    window.clearInterval(volumeRamp.current);
    const job = { from, to, timer: 0, promoted: false };
    mix.current = job;
    to.volume = 0;
    to.currentTime = start;
    void to.play().then(() => {
      if (mix.current !== job) return;
      if (!latest.current.transition || from.paused || !promote(to, candidate.src)) {
        resetMix();
        onFailure?.();
        return;
      }
      job.promoted = true;
      prepared.current = null;
      measured.current = { src: candidate.src, profile: toProfile };
      const begin = performance.now();
      job.timer = window.setInterval(() => {
        const progress = Math.min(1, (performance.now() - begin) / (seconds * 1000));
        const loudness = crossfadeVolumes(progress, plan.shape, volumeFor(fromSrc, fromProfile),
          volumeFor(candidate.src, toProfile), fromProfile.peak, toProfile.peak, plan.fromShape);
        from.volume = loudness.from;
        to.volume = loudness.to;
        if (progress === 1) {
          resetMix();
        }
      }, 20);
    }).catch(() => {
      if (mix.current !== job) return;
      resetMix();
      onFailure?.();
    });
    return true;
  }, [active, resetMix, volumeFor]);

  const setTrackVolume = useCallback((deck: HTMLAudioElement, src: string) => {
    window.clearInterval(volumeRamp.current);
    deck.volume = volumeFor(src);
  }, [volumeFor]);

  return { startCrossfade, resetMix, setTrackVolume };
}
