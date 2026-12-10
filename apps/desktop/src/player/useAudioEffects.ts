import { useCallback, useEffect, useRef } from "react";
import type { RefObject } from "react";
import type { QueueItem } from "./PlayerContext";
import type { PlaybackPreferences } from "./playbackPreferences";
import { SEEK_FADE_MIN, cachedProfile, crossfadeVolumes, fadeAfterSeek, leadChanged, loadAudioProfile, normalizedVolume, onProfileRetry, planCrossfade, type AudioProfile } from "./audioProfile";
import { MIN_CONFIDENCE, planRemix, type RemixPlan, type RemixSide } from "./remix";
import { cancelFx, deckLevel, fxReady, prepareSource, registerDecks, setDeckVolume, startFx, wantFx } from "./djfxGraph";
import type { Technique } from "./djfxEngine";
import { isSavingStream } from "../library/savingStream";
import { planFx, planSkip, type FxPlan, type FxSide } from "./djfxPlan";

// Dpgk-Remix：つなぐ位置の、この秒数前になったら、ぴったりの時刻に始める予約をする（再生位置の知らせは 1 秒に数回しか来ないため）
const REMIX_LEAD_SECONDS = 1.2;
// 重ね始めて少したってから、一度だけ拍のずれを直す（再生を始めるまでの遅れの分）
const REMIX_NUDGE_AFTER_SECONDS = 0.15;
const REMIX_NUDGE_SECONDS = 0.015; // これより小さいずれは直さない
// 再生位置を動かした先が、Dpgk-Remix のつなぐ位置のこの秒数前より後ろなら、拍ではつながない（動かした直後に切り替わらないように）
const REMIX_SEEK_CLEARANCE = 3;
const HANDOFF_FADE_MS = 700; // 表示を次の曲へ入れ替えるときの、ふわっとする長さ（index.css の mix-handoff と同じ）
// 手で「次の曲」「前の曲」へ進むときに重ねる長さ。自動のつなぎ（6〜10 秒）よりずっと短く、押した手応えを残す（2.5 秒では長いと言われて 1.2 秒に）
export const SKIP_FADE_SECONDS = 1.2;
// DJ の技：技が始まるこの秒数前に、始める予約をする（再生位置の知らせは 1 秒に数回しか来ないため）
const FX_LEAD_SECONDS = 1.5;
// 技の始まりの、この秒数前に作業場所へ知らせる（知らせが届くまでの余裕）
const FX_NOTICE_SECONDS = 0.3;
const RECENT_TECHNIQUES = 3;
const FX_SKIP_DELAY = 0.03; // 「次の曲」を押してから技が始まるまで（作業場所へ知らせが届く余裕） // 「直前と同じ技は出さない」「大技のあとは控えめに」のために覚えておく数

// 表示が次の曲に入れ替わったことを、画面全体に短いあいだ知らせる（ジャケットと曲名をふわっと出す）
let handoffTimer = 0;
function markHandoff() {
  const root = document.documentElement;
  window.clearTimeout(handoffTimer);
  root.dataset.mixHandoff = "";
  handoffTimer = window.setTimeout(() => delete root.dataset.mixHandoff, HANDOFF_FADE_MS);
}

const fxSide = (profile: AudioProfile, duration: number): FxSide => ({
  beat: profile.beat, headSilence: profile.headSilence, introSec: profile.introSec, outroSec: profile.outroSec,
  audibleSec: profile.audibleSec, drive: profile.motion.drive, impacts: profile.motion.impacts, duration,
  level: profile.motion.level, stepSeconds: profile.motion.stepSeconds,
});

const remixSide = (profile: AudioProfile): RemixSide => ({
  beat: profile.beat, headSilence: profile.headSilence, introSec: profile.introSec, outroSec: profile.outroSec, audibleSec: profile.audibleSec,
  level: profile.motion.level, stepSeconds: profile.motion.stepSeconds,
});

type Options = {
  active: RefObject<HTMLAudioElement | null>;
  firstFx: RefObject<HTMLAudioElement | null>;
  secondFx: RefObject<HTMLAudioElement | null>;
  chooseDeck: (src: string, except?: HTMLAudioElement | null) => HTMLAudioElement | null;
  current: QueueItem | null;
  currentSrc: string;
  next: QueueItem | null;
  preferences: PlaybackPreferences;
  volume: number;
};

type Prepared = { item: QueueItem; src: string; profile: AudioProfile; deck: HTMLAudioElement | null };
// 重ねている 1 回分。running：2 曲の音量を動かしている。promoted：画面の「再生中」が次の曲に切り替わった。
// wait：Dpgk-Remix の、始める時刻の予約。handoff：今すぐ「再生中」を次の曲に切り替える
// fx：DJ の技で重ねている（途中でやめるときは、作業場所の技もやめる）。cue：次の曲を鳴らし始める予約
type Mix = { from: HTMLAudioElement; to: HTMLAudioElement; timer: number; promoted: boolean; running?: boolean; wait?: number;
  handoff?: () => boolean; fx?: boolean; cue?: number;
  start?: () => void }; // start：次の曲をまだ鳴らしていないあいだの、鳴らす処理（技の時間割で鳴らすとき）

export function releaseAudio(audio: HTMLAudioElement, keepUrl?: string) {
  const src = audio.getAttribute("src");
  audio.pause();
  if (!src) return;
  audio.removeAttribute("src");
  audio.load();
  if (src.startsWith("blob:") && src !== keepUrl) URL.revokeObjectURL(src);
}

export function useAudioEffects({ active, firstFx, secondFx, chooseDeck, current, currentSrc, next, preferences, volume }: Options) {
  const measured = useRef<{ src: string; profile: AudioProfile } | null>(null);
  const prepared = useRef<Prepared | null>(null);
  const mix = useRef<Mix | null>(null);
  const seekMark = useRef<{ src: string; remaining: number } | null>(null); // 最後に再生位置を動かした曲と、そこから終わりまでの長さ
  const volumeRamp = useRef(0);
  const fxPlan = useRef<{ key: string; plan: FxPlan | null } | null>(null); // 同じ 2 曲のあいだは、選んだ技を変えない
  const recentFx = useRef<Technique[]>([]);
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
      setDeckVolume(audio, expected);
      return;
    }
    if (Math.abs(expected - deckLevel(audio)) < 0.002) return;
    const begin = performance.now();
    const initial = deckLevel(audio);
    volumeRamp.current = window.setInterval(() => {
      const progress = Math.min(1, (performance.now() - begin) / 200);
      setDeckVolume(audio, initial + (expected - initial) * progress);
      if (progress === 1) window.clearInterval(volumeRamp.current);
    }, 20);
  }, [active, volumeFor]);

  const preloadPrepared = useCallback(() => {
    const candidate = prepared.current;
    if (!candidate || mix.current || candidate.deck) return;
    const deck = chooseDeck(candidate.src, active.current);
    if (!deck) return;
    releaseAudio(deck, candidate.src);
    candidate.deck = deck;
    deck.preload = "auto";
    setDeckVolume(deck, 0);
    // 先読みした再生器は、鳴らし始めるまで消音にしておく。iPhone は、止まっている再生器でも、前に鳴らしたことがあって
    // 曲を読み込んだものを「再生中の曲」の持ち主に選ぶことがあり、ロック画面のボタンが ▶ のままになる。
    // 消音の再生器は選ばれない（鳴らす直前に消音を外す）
    deck.muted = true;
    prepareSource(deck, candidate.src);
    deck.src = candidate.src;
    deck.load();
  }, [active, chooseDeck]);

  const resetMix = useCallback((preload = true) => {
    const job = mix.current;
    if (!job) return;
    mix.current = null;
    window.clearInterval(job.timer);
    window.clearTimeout(job.wait);
    window.clearTimeout(job.cue);
    if (job.fx) cancelFx(); // 途中でやめた（最後まで鳴らし終えたときは、fx を外してから呼ぶ）
    if (job.promoted) {
      // 次の曲を鳴らす前に取りやめた場合も、先読みの消音を残さない（残すと、再生ボタンを押しても音が出ない）
      job.to.muted = false;
      releaseAudio(job.from);
      updateVolume();
      if (preload) preloadPrepared();
    } else {
      job.to.pause();
      setDeckVolume(job.to, 0);
      updateVolume(); // 予約のあいだに変えた音量を、鳴っている曲に当て直す
    }
  }, [preloadPrepared, updateVolume]);

  // 変更した音量をすぐつまみに追従させる。曲の計測結果で補正が入り始めるときだけ緩やかに反映する。
  useEffect(() => { updateVolume(); }, [volume, updateVolume]);
  useEffect(() => { updateVolume(true); }, [preferences.normalize, updateVolume]);
  useEffect(() => {
    if (!preferences.transition) resetMix();
  }, [preferences.transition, resetMix]);
  // DJ の技の作業場所：2 つの再生器を登録し、Dpgk-Remix を選んでいるあいだは通す準備をする
  useEffect(() => {
    if (firstFx.current && secondFx.current) registerDecks(firstFx.current, secondFx.current);
  }, [firstFx, secondFx]);
  useEffect(() => { wantFx(preferences.transition && preferences.remix); }, [preferences.transition, preferences.remix]);

  // 小さくした音声はサーバーが作るのに数秒かかるので、次の曲の分を先に頼んでおく（本文は受け取らない）。
  // 曲の変わり目が空くと、画面を消したスマホでは続きが鳴らなくなることがある
  useEffect(() => {
    if (!next) return;
    const src = next.src();
    if (isSavingStream(src)) void fetch(src, { method: "HEAD", mode: "no-cors" }).catch(() => {});
    else if (src.startsWith("blob:")) URL.revokeObjectURL(src);
  }, [next]);

  const { normalize, transition } = preferences;
  useEffect(() => {
    if (!current || !currentSrc || (!normalize && !transition)) return;
    const controller = new AbortController();
    let done = false;
    const measure = () => {
      if (done || controller.signal.aborted) return;
      void loadAudioProfile(currentSrc, current.durationSec, controller.signal).then((profile) => {
        if (!profile || controller.signal.aborted) return;
        done = true;
        measured.current = { src: currentSrc, profile };
        updateVolume(true);
      });
    };
    measure();
    // 通信の失敗で測れなかったときは、読み直してよい時が来たら、もう一度測る（曲が変わるまで諦めない）
    const stopRetry = onProfileRetry(measure);
    return () => {
      stopRetry();
      controller.abort();
    };
  }, [current, currentSrc, normalize, transition, updateVolume]);

  useEffect(() => {
    if (!transition || !current || !next || next.id === current.id) return;
    const controller = new AbortController();
    const src = next.src();
    let candidate: Prepared | null = null;
    const measure = () => {
      if (candidate !== null || controller.signal.aborted) return;
      void loadAudioProfile(src, next.durationSec, controller.signal).then((profile) => {
        if (!profile || controller.signal.aborted || candidate !== null) return;
        candidate = { item: next, src, profile, deck: null };
        prepared.current = candidate;
        preloadPrepared();
      });
    };
    measure();
    // 次の曲も、通信の失敗で測れなかったときは、読み直してよい時が来たらもう一度測る
    const stopRetry = onProfileRetry(measure);
    return () => {
      stopRetry();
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
    const firstDeck = firstFx.current;
    const secondDeck = secondFx.current;
    return () => {
      resetMix(false);
      window.clearInterval(volumeRamp.current);
      if (firstDeck) releaseAudio(firstDeck);
      if (secondDeck) releaseAudio(secondDeck);
    };
  }, [firstFx, secondFx, resetMix]);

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
    setDeckVolume(to, 0);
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
      to.muted = false; // 先読みのあいだの消音を、鳴らす前に外す（鳴らしてから外すと、iPhone が止めることがある）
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
          setDeckVolume(from, loudness.from);
          setDeckVolume(to, loudness.to);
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

  // Dpgk-Remix の DJ の技：前の曲が plan.fromAt に来る瞬間（切り替えの瞬間）を軸に、作業場所（djfxGraph）で技を掛ける。
  // 次の曲は timeline.toEntry の時刻に plan.toStart から鳴らし、画面は plan.handoff の時刻に次の曲へ切り替える
  const startFxMix = useCallback((plan: FxPlan, from: HTMLAudioElement, to: HTMLAudioElement, candidate: Prepared,
    fromSrc: string, fromProfile: AudioProfile, promote: (deck: HTMLAudioElement, src: string) => boolean): boolean => {
    window.clearInterval(volumeRamp.current);
    const tl = plan.timeline;
    const toProfile = candidate.profile;
    const first = Math.min(tl.fxStart, tl.toEntry); // 切り替えの瞬間から見て、いちばん早く何かが起きる時刻
    const job: Mix = { from, to, timer: 0, promoted: false, fx: true };
    mix.current = job;
    setDeckVolume(to, 0);
    to.currentTime = plan.toStart; // 先に位置を合わせて、読み込ませておく
    const rate = from.playbackRate || 1;
    const delay = Math.max(0, ((plan.fromAt + first - FX_NOTICE_SECONDS - from.currentTime) / rate) * 1000);
    job.wait = window.setTimeout(() => {
      if (mix.current !== job) return;
      const switchIn = (plan.fromAt - from.currentTime) / rate;
      // 止めた・動かした・遅れすぎた（裏に回って時計が間引かれたなど）ときは、技を掛けずにオートミックスでつなぐ
      if (!latest.current.transition || from.paused || from.seeking || switchIn + first < 0.02 ||
          !startFx(tl, from, to, switchIn)) {
        if (fxPlan.current) fxPlan.current.plan = null;
        job.fx = false;
        resetMix();
        return;
      }
      setDeckVolume(from, volumeFor(fromSrc, fromProfile));
      setDeckVolume(to, volumeFor(candidate.src, toProfile)); // 鳴らし始めるまでは、作業場所が音を出さない
      recentFx.current = [tl.technique, ...recentFx.current].slice(0, RECENT_TECHNIQUES);
      job.running = true;
      job.handoff = () => {
        const done = takeOver(job, candidate, toProfile, promote);
        if (done) markHandoff();
        return done;
      };
      const switchAt = performance.now() + switchIn * 1000; // 切り替えの瞬間（画面の時計で）
      job.start = () => {
        job.start = undefined;
        window.clearTimeout(job.cue);
        // 予約より遅れて鳴らすときは、その分だけ次の曲を先へ進めて、時間割に合わせる
        to.currentTime = plan.toStart + Math.max(0, (performance.now() - switchAt) / 1000 - tl.toEntry);
        to.muted = false; // 先読みのあいだの消音を、鳴らす前に外す（鳴らしてから外すと、iPhone が止めることがある）
        void to.play().then(() => {
          // 重ねる技（前の曲がまだ鳴っている）では、拍がずれないように一度だけ直す
          window.setTimeout(() => {
            if (mix.current !== job || from.paused || tl.toEntry >= 0) return;
            const error = (to.currentTime - plan.toStart) - (from.currentTime - (plan.fromAt + tl.toEntry));
            if (Math.abs(error) > REMIX_NUDGE_SECONDS) to.currentTime -= error;
          }, REMIX_NUDGE_AFTER_SECONDS * 1000);
        }).catch(() => {
          if (mix.current === job) resetMix();
        });
      };
      job.cue = window.setTimeout(() => {
        if (mix.current === job) job.start?.();
      }, Math.max(0, switchAt + tl.toEntry * 1000 - performance.now()));
      const finishAt = Math.max(plan.handoff, plan.release) + 0.05;
      job.timer = window.setInterval(() => {
        const t = (performance.now() - switchAt) / 1000;
        if (!job.promoted && t >= plan.handoff && !job.handoff?.()) return;
        if (t >= finishAt && job.promoted) {
          // 画面が裏に回ってタイマーが遅れると、鳴らす予約より先にここへ来る。取りやめる前に、次の曲を鳴らす
          job.start?.();
          job.fx = false; // 最後まで掛けた。エコーや残響の残りは、作業場所が鳴らし終える
          resetMix();
        }
      }, 20);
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
    // Dpgk-Remix（DJ の技が使えるとき）：選んだ技の時間割で始める。始める位置を過ぎていたら、オートミックスでつなぐ
    const fx = latest.current.remix && fxReady(from, to);
    if (fx) {
      const key = `${fromSrc}→${candidate.src}`;
      if (fxPlan.current?.key !== key) {
        fxPlan.current = { key, plan: planFx(fxSide(fromProfile, from.duration), fxSide(toProfile, to.duration),
          { recent: recentFx.current, random: Math.random }) };
      }
      const plan = fxPlan.current.plan;
      if (plan) {
        const first = plan.fromAt + Math.min(plan.timeline.fxStart, plan.timeline.toEntry);
        const soughtPast = !!mark && from.duration - mark.remaining > first - REMIX_SEEK_CLEARANCE;
        if (!soughtPast && from.currentTime <= first - FX_NOTICE_SECONDS - 0.05 && plan.toStart + 4 < to.duration) {
          if (from.currentTime < first - FX_LEAD_SECONDS) return false; // まだ早い
          return startFxMix(plan, from, to, candidate, fromSrc, fromProfile, promote);
        }
      }
    }
    // Dpgk-Remix（技が使えないとき）：拍を読んでつなげるなら、その位置で始める。位置を過ぎていたら（シークしたときなど）、オートミックスでつなぐ
    if (latest.current.remix && !fx) {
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
    setDeckVolume(to, 0);
    to.currentTime = start;
    to.muted = false; // 先読みのあいだの消音を、鳴らす前に外す（鳴らしてから外すと、iPhone が止めることがある）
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
        setDeckVolume(from, loudness.from);
        setDeckVolume(to, loudness.to);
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
  }, [active, resetMix, startFxMix, startRemix, takeOver, volumeFor]);

  // 手で「次の曲」へ進む：画面はすぐ次の曲にし、音は前の曲を下げながら次の曲を上げる。
  // 次の曲の先読みがまだでも、読み込めるまで前の曲を鳴らしておき、鳴り始めてから重ねる。
  // 重ねない（false）のは、つなぎがオフ・一時停止中・何も鳴っていないとき
  const startSkip = useCallback((item: QueueItem, promote: (deck: HTMLAudioElement, src: string) => boolean,
    onFailure: (deck?: HTMLAudioElement) => void, backward = false): boolean => {
    if (!latest.current.transition || !active.current || active.current.paused || active.current.ended) return false;
    resetMix(false); // 重ねている途中なら終わらせる（連打したら、いま画面に出ている曲から次へ重ねる）
    const from = active.current;
    if (!from || from.paused || !from.getAttribute("src")) return false;
    const candidate = prepared.current;
    const ready = candidate?.item === item && candidate.deck && candidate.deck !== from &&
      candidate.deck.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA
      ? candidate : null;
    const src = ready?.src ?? item.src();
    const to = ready?.deck ?? chooseDeck(src, from);
    if (!to) {
      if (src.startsWith("blob:")) URL.revokeObjectURL(src);
      return false;
    }
    const profile = ready?.profile ?? cachedProfile(src);
    window.clearInterval(volumeRamp.current);
    if (!ready) {
      if (candidate?.deck) {
        if (candidate.deck !== to && candidate.deck !== from) releaseAudio(candidate.deck);
        candidate.deck = null;
      }
      releaseAudio(to, src);
      to.preload = "auto";
      prepareSource(to, src);
      to.src = src;
    }
    const job: Mix = { from, to, timer: 0, promoted: false };
    mix.current = job;
    // もう 1 つの再生器が再生を断られることがある（キー操作を「利用者の操作」と数えない端末など）。
    // そのままでは曲名だけ進んで音が出ないので、鳴っていた再生器で次の曲を流し直す
    const retryOnPrevious = (reason: unknown) => {
      if (mix.current !== job) return;
      resetMix(false);
      if (reason instanceof DOMException && reason.name === "NotAllowedError") onFailure(from);
    };
    setDeckVolume(to, 0);
    const start = profile ? Math.max(0, profile.headSilence - 0.05) : 0;
    to.currentTime = start;
    const fromSrc = from.getAttribute("src") ?? "";
    const fromLevel = deckLevel(from);
    // Dpgk-Remix（DJ の技が使えるとき）：押した瞬間に短い技を掛け、次の曲は技の時間割で鳴らす
    if (latest.current.remix && fxReady(from, to)) {
      const beat = cachedProfile(fromSrc)?.beat;
      const tl = planSkip({ recent: recentFx.current, random: Math.random, backward },
        beat && beat.confidence >= MIN_CONFIDENCE ? 60 / beat.bpm : null);
      if (!promote(to, src)) {
        resetMix(false);
        onFailure();
        return true;
      }
      job.promoted = true;
      job.running = true;
      job.fx = true;
      prepared.current = null;
      measured.current = profile ? { src, profile } : null;
      markHandoff();
      setDeckVolume(to, volumeFor(src, profile ?? undefined));
      startFx(tl, from, to, FX_SKIP_DELAY);
      recentFx.current = [tl.technique, ...recentFx.current].slice(0, RECENT_TECHNIQUES);
      job.start = () => {
        job.start = undefined;
        window.clearTimeout(job.cue);
        to.muted = false; // 先読みのあいだの消音を、鳴らす前に外す（鳴らしてから外すと、iPhone が止めることがある）
        void to.play().catch(retryOnPrevious);
      };
      job.cue = window.setTimeout(() => {
        if (mix.current === job) job.start?.();
      }, (FX_SKIP_DELAY + tl.toEntry) * 1000);
      const begin = performance.now();
      const finishAt = FX_SKIP_DELAY + Math.max(tl.toEntry, tl.fromExit) + 0.1;
      job.timer = window.setInterval(() => {
        if ((performance.now() - begin) / 1000 < finishAt) return;
        job.start?.(); // 鳴らす予約より先にここへ来たら（タイマーの遅れ）、次の曲を鳴らしてから終える
        job.fx = false;
        resetMix();
      }, 20);
      return true;
    }
    to.muted = false; // 先読みのあいだの消音を、鳴らす前に外す（鳴らしてから外すと、iPhone が止めることがある）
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
        setDeckVolume(from, loudness.from);
        setDeckVolume(to, loudness.to);
        if (progress === 1) resetMix();
      }, 20);
    }).catch(retryOnPrevious);
    return true;
  }, [active, chooseDeck, resetMix, volumeFor]);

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
    if (job.fx) return true; // 技の最中：画面だけ次の曲に切り替え、音は技の時間割どおりに続ける
    resetMix();
    return true;
  }, [resetMix]);

  const setTrackVolume = useCallback((deck: HTMLAudioElement, src: string) => {
    seekMark.current = null; // 曲を読み込み直したら、前の位置の覚えは使わない
    // 音源に合う再生器を選び直した結果、先読み中の再生器を上書きすることがある。
    if (prepared.current?.deck === deck) prepared.current.deck = null;
    window.clearInterval(volumeRamp.current);
    setDeckVolume(deck, volumeFor(src));
  }, [volumeFor]);

  return { startCrossfade, startSkip, resetMix, setTrackVolume, noteSeek, mixPending, finishMix };
}
