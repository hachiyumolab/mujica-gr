import { useCallback, useEffect, useRef } from "react";
import type { RefObject } from "react";
import type { QueueItem } from "./PlayerContext";
import type { PlaybackPreferences } from "./playbackPreferences";
import { cachedProfile, crossfadeVolumes, loadAudioProfile, normalizedVolume, planCrossfade, type AudioProfile } from "./audioProfile";
import { planRemix, type RemixPlan, type RemixSide } from "./remix";

// Dpgk-Remix：つなぐ位置の、この秒数前になったら、ぴったりの時刻に始める予約をする（再生位置の知らせは 1 秒に数回しか来ないため）
const REMIX_LEAD_SECONDS = 1.2;
// 重ね始めて少したってから、一度だけ拍のずれを直す（再生を始めるまでの遅れの分）
const REMIX_NUDGE_AFTER_SECONDS = 0.15;
const REMIX_NUDGE_SECONDS = 0.015; // これより小さいずれは直さない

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
type Mix = { from: HTMLAudioElement; to: HTMLAudioElement; timer: number; promoted: boolean; wait?: number }; // wait：Dpgk-Remix の、始める時刻の予約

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
    // 重ねている最中（昇格したあと）は、音量はつなぎの計算が毎回決めるので、ここでは触らない。
    // 予約しただけ（Dpgk-Remix の待ち時間など）のあいだは、鳴っている曲の音量を誰も動かしていないので、つまみの値をそのまま当てる
    if (!audio || mix.current?.promoted) return;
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
        if (!latest.current.transition || from.paused || !promote(to, candidate.src)) {
          resetMix();
          onFailure?.();
          return;
        }
        job.promoted = true;
        prepared.current = null;
        measured.current = { src: candidate.src, profile: toProfile };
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
          if (progress === 1) resetMix();
        }, 20);
      }).catch(() => {
        if (mix.current !== job) return;
        resetMix();
        onFailure?.();
      });
    }, delay);
    return true;
  }, [resetMix, volumeFor]);

  const startCrossfade = useCallback((item: QueueItem, automatic: boolean,
    promote: (deck: HTMLAudioElement, src: string) => boolean, onFailure?: () => void): boolean => {
    // Dpgk-Remix の予約中に、手で「次へ」などを押したとき：予約を取り消して、手で押したとき用の短いクロスフェードでつなぐ。
    // （取り消さないと、ここで断られて、先読みした次の曲も捨てて読み直し、ブツッと切り替わっていた）
    if (!automatic && mix.current && !mix.current.promoted) resetMix(false);
    const from = active.current;
    const candidate = prepared.current;
    const to = candidate?.deck;
    if (!latest.current.transition || mix.current || !from || from.paused || from.seeking || !to ||
        candidate.item !== item || to.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) return false;
    const fromSrc = from.getAttribute("src") ?? "";
    const fromProfile = measured.current?.src === fromSrc ? measured.current.profile : cachedProfile(fromSrc);
    if (!fromProfile || !Number.isFinite(from.duration) || !Number.isFinite(to.duration)) return false;
    const toProfile = candidate.profile;
    // Dpgk-Remix：拍を読んでつなげるなら、その位置で始める。位置を過ぎていたら（シークしたときなど）、オートミックスでつなぐ
    if (automatic && latest.current.remix) {
      const remix = planRemix(remixSide(fromProfile), remixSide(toProfile));
      if (remix && remix.toAt + remix.seconds < to.duration && from.currentTime <= remix.fromAt + 0.04) {
        if (from.currentTime < remix.fromAt - REMIX_LEAD_SECONDS) return false; // まだ早い
        return startRemix(remix, from, to, candidate, fromSrc, fromProfile, promote, onFailure);
      }
    }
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
  }, [active, resetMix, startRemix, volumeFor]);

  const setTrackVolume = useCallback((deck: HTMLAudioElement, src: string) => {
    window.clearInterval(volumeRamp.current);
    deck.volume = volumeFor(src);
  }, [volumeFor]);

  return { startCrossfade, resetMix, setTrackVolume };
}
