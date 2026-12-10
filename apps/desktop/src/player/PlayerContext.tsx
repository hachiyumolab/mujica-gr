// 再生の中心。キューは 1 つ。音源に合わせて再生器を選び、曲間を重ねる間だけ 2 つで鳴らす。
// 画面（ライブラリなど）の中に置くと、別の画面へ移ったときに一緒に消えて音が止まってしまうため、
// App の一番外側に置き、どの画面からも usePlayer() で操作する。
// 流す順番は「順番」（キューの添字の並び）で持ち、シャッフルのときはこれを並べ替える。
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { t } from "../i18n";
import type { AudioHTMLAttributes, ReactNode } from "react";
import { createPortal } from "react-dom";
import { useMediaSession } from "./useMediaSession";
import { hasHandPicked, moveInOrder, dropUpcoming, insertAfter, nextRepeat, previousTrackPosition, shuffledOrder, stepOrder, straightOrder, withoutFromOrder, type Repeat } from "./queue";
import { clampSeek, previousAction } from "./transport";
import { mixModeOf, withMixMode, type MixMode, type PlaybackPreferences } from "./playbackPreferences";
import { releaseAudio, useAudioEffects } from "./useAudioEffects";
import { canUseFxSource, cancelFx, prepareSource } from "./djfxGraph";
import { heardDelta, listenThreshold, type Listen, type TrackMemory } from "../listening/listeningData";
import { listeningId, saveListen } from "../listening/listeningStore";
import { OverlayScrollbar } from "../OverlayScrollbar";
import { isGamePlaying } from "../game/gamePlaying";
import { coverAt } from "../screens/libraryData";
import { preloadImage } from "./artworkPreload";
import { classifyLoadFailure, recoverDelay, stallStep, type LoadFailure, type StallState } from "./stallWatch";

// キューの 1 曲分。src は再生する直前に呼ぶ（デモの無音データなどを、必要になったときだけ作るため）。
export type QueueItem = {
  id: string;
  title: string;
  artist: string;
  album: string;
  durationSec: number;
  art: string | null; // ジャケットの URL（無ければ null）
  src: () => string;
  listening?: { scope: string; track: TrackMemory };
  discoveryReason?: string;
};

// すぐ変わる値（再生位置は 1 秒に何度も、音量はスライダーを動かすたびに変わる）。
// 曲の一覧などが毎回描き直されないよう、ほかの情報とは別の入れ物で配る
type PlayerLive = {
  elapsed: number; // 再生位置（秒）
  duration: number; // 曲の長さ（秒）。音声から分かればそちらを優先する
  volume: number; // 0〜1
};

type Player = {
  current: QueueItem | null; // 今の曲（何も読み込んでいなければ null）
  isPlaying: boolean;
  error: string | null;
  reconnecting: boolean;
  hasPrev: boolean;
  hasPreviousTrack: boolean; // 曲頭へ戻す操作を含めず、右スワイプで移れるか
  hasNext: boolean;
  shuffle: boolean;
  repeat: Repeat;
  playQueue: (items: QueueItem[], start: number, order?: "straight" | "shuffle") => void;
  requestQueue: (items: QueueItem[], start: number, order?: "straight" | "shuffle") => void;
  restoreQueue: (items: QueueItem[], index: number, position: number, shuffled: boolean, picked?: number[]) => void;
  setIdleQueue: (items: QueueItem[]) => void; // 何も流れていないとき、再生ボタンで流す並び
  toggle: () => void;
  pause: () => void; // 止めるだけ（何度呼んでも、再生が始まることはない）
  next: () => void;
  prev: () => void;
  previousTrack: () => void;
  seek: (sec: number) => void;
  seekBy: (delta: number) => void; // 今の位置から前後へ動かす
  setVolume: (v: number) => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void; // オフ → すべて → 1 曲 → オフ
  upcoming: () => { item: QueueItem; pos: number; id: number }[]; // これから流れる曲（今の曲の次から、順番どおり）。id は並び替えても変わらない番号
  clearUpcoming: () => void; // 「次に再生」の曲を、すべてキューから外す
  move: (id: number, target: number, after: boolean) => void; // 次に再生の id の曲を、target の曲の前か後ろへ動かす
  playAt: (pos: number) => void; // 順番の pos 番目へ飛ぶ（キューの一覧から選んだとき）
  playNext: (items: QueueItem[]) => void; // 今の曲のすぐ後に、並べた順に差し込む（何も流れていなければ、すぐ流す）
  addToQueue: (items: QueueItem[]) => void; // キューの最後に足す（何も流れていなければ、すぐ流す）
  forget: (id: string) => void; // ライブラリから外した曲を、キューからも外す（流れていれば止める）
  clearError: () => void;
  autoMix: boolean; // 曲と曲をつなぐか（オートミックスか Dpgk-Remix）
  mixMode: MixMode; // 曲のつなぎ方（オフ／オートミックス／Dpgk-Remix）
  setMixMode: (mode: MixMode) => void; // 設定の「再生」と同じ選択（キューの一覧からも変えられる）
};

const PlayerContext = createContext<Player | null>(null);
const PlayerLiveContext = createContext<PlayerLive>({ elapsed: 0, duration: 0, volume: 0.7 });

// 読み込めなかった音源について、サーバーに尋ねる（HEAD。本文は受け取らない）。8 秒で答えが無ければ、通信の失敗とみなす。
// 再生器のエラーからは応答の状態（404 など）が分からないので、「ファイルが無い」と「つながらない」を、ここで見分ける
async function probeSource(src: string): Promise<{ status?: number; failed: boolean }> {
  if (!/^https?:/i.test(src)) return { failed: false, status: 200 }; // 端末の中の音源（blob:）は、通信の問題ではない
  const abort = new AbortController();
  const timer = window.setTimeout(() => abort.abort(), 8000);
  try {
    const res = await fetch(src, { method: "HEAD", cache: "no-store", signal: abort.signal });
    return { status: res.status, failed: false };
  } catch {
    return { failed: true };
  } finally {
    window.clearTimeout(timer);
  }
}

// 失敗の理由ごとの、利用者に出す文言
const FAILURE_MESSAGE = {
  missing: "player.errorLoad", // ファイルが移動・削除された可能性
  network: "player.errorNetwork", // 接続を確認して、もう一度
  unplayable: "player.errorPlayCheck", // 接続先と曲の状態を確認
} as const satisfies Record<LoadFailure, string>;

const VOLUME_KEY = "mujica.volume"; // 音量は端末ごとに覚えておく
const MODE_KEY = "mujica.playMode"; // シャッフルとリピートも覚えておく
const SEEK_STEP_SEC = 5; // ← → キーで動かす秒数

// 保存した音量を読む。読めなければ 0.7。
function loadVolume(): number {
  try {
    const raw = window.localStorage.getItem(VOLUME_KEY);
    const v = Number(raw);
    return raw !== null && Number.isFinite(v) && v >= 0 && v <= 1 ? v : 0.7;
  } catch {
    return 0.7;
  }
}

// 保存したシャッフルとリピートを読む。読めなければ、どちらもオフ。
function loadMode(): { shuffle: boolean; repeat: Repeat } {
  try {
    const raw = JSON.parse(window.localStorage.getItem(MODE_KEY) ?? "{}");
    const repeat: Repeat = raw.repeat === "all" || raw.repeat === "one" ? raw.repeat : "off";
    return { shuffle: raw.shuffle === true, repeat };
  } catch {
    return { shuffle: false, repeat: "off" };
  }
}

export function PlayerProvider({ children, preferences, onPreferences }: {
  children: ReactNode;
  preferences: PlaybackPreferences;
  onPreferences: (next: PlaybackPreferences) => void; // 再生の設定を変えて保存する（App が持つ）
}) {
  // 設定を変える関数は、いつも最新の値と関数を使う（描き直しのたびに入れ物の中身が変わらないように）
  const preferencesRef = useRef({ preferences, onPreferences });
  preferencesRef.current = { preferences, onPreferences };
  const setMixMode = useCallback((mode: MixMode) => {
    const { preferences: cur, onPreferences: save } = preferencesRef.current;
    if (mixModeOf(cur) !== mode) save(withMixMode(cur, mode));
  }, []);
  const audioRef = useRef<HTMLAudioElement>(null);
  const firstFxRef = useRef<HTMLAudioElement>(null);
  const secondFxRef = useRef<HTMLAudioElement>(null);
  const firstDirectRef = useRef<HTMLAudioElement>(null);
  const secondDirectRef = useRef<HTMLAudioElement>(null);
  const bindFirstDirect = useCallback((audio: HTMLAudioElement | null) => {
    firstDirectRef.current = audio;
    if (audio && !audioRef.current) audioRef.current = audio;
  }, []);

  const chooseDeck = useCallback((src: string, except?: HTMLAudioElement | null) => {
    // CORS の許可が確認できない音源は、Web Audio に接続していない再生器で鳴らす。
    const [first, second] = canUseFxSource(src)
      ? [firstFxRef.current, secondFxRef.current] : [firstDirectRef.current, secondDirectRef.current];
    if (except === first) return second;
    if (except === second) return first;
    return audioRef.current === second ? second : first;
  }, []);

  useEffect(() => {
    const first = firstDirectRef.current;
    const second = secondDirectRef.current;
    return () => {
      if (first) releaseAudio(first);
      if (second) releaseAudio(second);
    };
  }, []);
  // キュー・順番・位置は、曲の終わり（onEnded）など古い描画のままの関数からも最新を読めるよう ref に持つ
  const queueRef = useRef<QueueItem[]>([]);
  const orderRef = useRef<number[]>([]); // 流す順番（キューの添字の並び）
  const posRef = useRef(-1); // 順番の中の今の位置（何も読み込んでいなければ -1）
  const idleRef = useRef<QueueItem[]>([]);
  const attemptRef = useRef<{ listen: Listen; heard: number; sample?: { pos: number; at: number } } | null>(null);
  const restorePosition = useRef<number | null>(null);
  const wantsPlayback = useRef(false); // 音源のエラーで再生器が止まっても、利用者の再生・停止の意思は残す
  // 明示した再生順は、そのキューの間だけ使う。
  const queueShuffleRef = useRef<boolean | null>(null);
  const [queueShuffle, setQueueShuffle] = useState<boolean | null>(null);

  const [current, setCurrent] = useState<QueueItem | null>(null);
  const [currentSrc, setCurrentSrc] = useState("");
  const [pos, setPos] = useState(-1);
  const [queueLength, setQueueLength] = useState(0);
  const pickedRef = useRef(new Set<QueueItem>()); // 利用者が自分で足した・動かした曲
  const [orderVersion, setOrderVersion] = useState(0); // 順番を手で並び替えた回数（一覧と、次に重ねる曲を作り直すため）
  const [isPlaying, setIsPlaying] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [mediaDuration, setMediaDuration] = useState(0);
  const [volume, setVolumeState] = useState(loadVolume);
  const [mode, setMode] = useState(loadMode);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const [error, setError] = useState<string | null>(null);
  const [reconnecting, setReconnecting] = useState(false);
  const [pendingQueue, setPendingQueue] = useState<{ items: QueueItem[]; start: number; order?: "straight" | "shuffle" } | null>(null);
  const queueCancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!pendingQueue) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    queueCancelRef.current?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setPendingQueue(null);
    };
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("keydown", key, true);
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, [pendingQueue]);

  const nextPosition = mode.repeat === "one" ? null : stepOrder(pos, queueLength, 1, mode.repeat === "all");
  const nextItem = nextPosition === null ? null : queueRef.current[orderRef.current[nextPosition]] ?? null;
  const { startCrossfade, startSkip, resetMix, setTrackVolume, noteSeek, mixPending, finishMix } = useAudioEffects({
    active: audioRef, firstFx: firstFxRef, secondFx: secondFxRef, chooseDeck, current, currentSrc, next: nextItem, preferences, volume,
  });

  // 次の曲のジャケットを前もって読み込む（下の帯の小さい版と、再生画面の大きい版）。
  // 曲が変わった瞬間に、前の曲のジャケットが残ったり、空いたりしないように
  const nextArt = nextItem?.art;
  useEffect(() => {
    if (!nextArt) return;
    preloadImage(coverAt(nextArt, 160));
    preloadImage(coverAt(nextArt, 960));
  }, [nextArt]);

  // 次に開いたときのために選んだ音量を覚えておく。
  useEffect(() => {
    try {
      window.localStorage.setItem(VOLUME_KEY, String(volume));
    } catch {
      // 保存できない環境では、この回だけの音量として使う
    }
  }, [volume]);

  // シャッフルとリピートも、次に開いたときのために覚えておく
  useEffect(() => {
    try {
      window.localStorage.setItem(MODE_KEY, JSON.stringify(mode));
    } catch {
      // 保存できない環境では、この回だけの設定として使う
    }
  }, [mode]);

  // 読み込みに失敗した曲を、時間を置いて読み込み直す予約（src：どの音源か／resume：直ったら鳴らすか）
  const recoverRef = useRef<{ src: string; tries: number; timer: number | null; resume: boolean } | null>(null);
  const cancelRecover = useCallback(() => {
    const timer = recoverRef.current?.timer;
    if (timer != null) window.clearTimeout(timer);
    recoverRef.current = null;
    setReconnecting(false);
  }, []);

  const selectTrack = useCallback((p: number, item: QueueItem, src: string, position: number, duration: number) => {
    attemptRef.current = null;
    cancelRecover();
    posRef.current = p;
    setPos(p);
    setCurrent(item);
    setCurrentSrc(src);
    setElapsed(position);
    setMediaDuration(duration);
    setError(null);
  }, [cancelRecover]);

  // 順番の p 番目の曲を読み込んで、頭から流す
  const loadAt = useCallback((p: number, paused = false, position = 0, deck?: HTMLAudioElement) => {
    const item = queueRef.current[orderRef.current[p]];
    if (!item) return;
    resetMix();
    const src = item.src();
    const audio = deck ?? chooseDeck(src);
    if (!audio) {
      if (src.startsWith("blob:")) URL.revokeObjectURL(src);
      return;
    }
    const previousDeck = audioRef.current;
    audioRef.current = audio;
    if (previousDeck && previousDeck !== audio) releaseAudio(previousDeck, src);
    selectTrack(p, item, src, 0, 0);
    const previous = audio.getAttribute("src");
    if (previous?.startsWith("blob:") && previous !== src) URL.revokeObjectURL(previous);
    setTrackVolume(audio, src);
    prepareSource(audio, src); // DJ の技の作業場所に通せるよう、読める場所なら CORS で読む
    audio.muted = false; // 次の曲の先読みで消音にしていた再生器を使うこともある
    audio.src = src;
    wantsPlayback.current = !paused;
    if (paused) {
      restorePosition.current = position;
      setElapsed(position);
      audio.load();
      return;
    }
    restorePosition.current = null;
    audio.play().catch((e: unknown) => {
      // 続けて曲を送ったときの「前の読み込みを取り消した」は失敗ではない
      if (e instanceof DOMException && e.name === "AbortError") return;
      // 音源のエラーは onError が扱う。再接続の表示を play() の失敗で上書きしない。
      if (audioRef.current !== audio || audio.getAttribute("src") !== src || audio.error) return;
      setIsPlaying(false);
      setError(t("player.errorPlayCheck"));
    });
  }, [chooseDeck, resetMix, selectTrack, setTrackVolume]);

  const onPlaying = useCallback((audio: HTMLAudioElement) => {
    if (audio.currentSrc !== audio.src) return;
    const entry = queueRef.current[orderRef.current[posRef.current]]?.listening;
    if (!entry) return;
    if (!attemptRef.current) {
      const listen = { ...entry, id: listeningId(), startedAt: Date.now(), counted: false };
      attemptRef.current = { listen, heard: 0 };
      void saveListen(listen);
    }
    attemptRef.current.sample = { pos: audio.currentTime, at: performance.now() };
  }, []);

  // 順番の p 番目の曲へ、2 曲を重ねながら移る。automatic：曲の終わりに向けた自動のつなぎ／そうでなければ「次の曲」「前の曲」を押したとき。
  // backward：「前の曲」へ戻るとき（Dpgk-Remix では、巻き戻しにふさわしい技を使う）
  const crossfadeAt = useCallback((p: number, automatic: boolean, backward = false): boolean => {
    const item = queueRef.current[orderRef.current[p]];
    if (!item) return false;
    const oldPosition = posRef.current;
    const promote = (audio: HTMLAudioElement, src: string) => {
      if (posRef.current !== oldPosition || queueRef.current[orderRef.current[p]] !== item) return false;
      audioRef.current = audio;
      selectTrack(p, item, src, audio.currentTime, audio.duration);
      onPlaying(audio);
      setIsPlaying(true);
      return true;
    };
    if (automatic) return startCrossfade(item, promote);
    return startSkip(item, promote, (deck) => loadAt(p, false, 0, deck), backward);
  }, [loadAt, onPlaying, selectTrack, startCrossfade, startSkip]);

  // 並びを差し替えて、start 番目から流す。シャッフル中なら、選んだ曲のあとをばらばらにする
  const playQueue = useCallback(
    (items: QueueItem[], start: number, order?: "straight" | "shuffle") => {
      const shuffle = order === undefined ? null : order === "shuffle";
      queueShuffleRef.current = shuffle;
      setQueueShuffle(shuffle);
      queueRef.current = items;
      pickedRef.current = new Set();
      orderRef.current = (shuffle ?? modeRef.current.shuffle) ? shuffledOrder(items.length, start) : straightOrder(items.length);
      setQueueLength(items.length);
      loadAt(orderRef.current.indexOf(start));
    },
    [loadAt],
  );

  const setIdleQueue = useCallback((items: QueueItem[]) => {
    idleRef.current = items;
  }, []);

  const restoreQueue = useCallback((items: QueueItem[], index: number, position: number, shuffled: boolean, picked: number[] = []) => {
    if (!items.length || index < 0 || index >= items.length || posRef.current >= 0) return;
    queueRef.current = items;
    pickedRef.current = new Set(picked.flatMap((i) => items[i] ?? []));
    orderRef.current = straightOrder(items.length);
    queueShuffleRef.current = shuffled;
    setQueueShuffle(shuffled);
    setQueueLength(items.length);
    loadAt(index, true, position);
  }, [loadAt]);

  // 曲 ID と再生順だけを保存し、音源 URL は次回ライブラリから組み立てる。
  useEffect(() => {
    const save = () => {
      const index = posRef.current;
      const item = queueRef.current[orderRef.current[index]];
      if (!item?.listening || index < 0) return;
      const scope = item.listening.scope;
      const ordered = orderRef.current.map((i) => queueRef.current[i]);
      if (ordered.some((row) => row?.listening?.scope !== scope)) return;
      const ids = ordered.map((row) => row.id);
      const picked = ordered.flatMap((row, i) => (pickedRef.current.has(row) ? [i] : []));
      try {
        localStorage.setItem("mujica.resume", JSON.stringify({ scope, ids, index, picked,
          position: restorePosition.current ?? audioRef.current?.currentTime ?? 0,
          shuffled: queueShuffleRef.current ?? modeRef.current.shuffle }));
      } catch { /* 保存できなくても再生は続ける。 */ }
    };
    const timer = window.setInterval(save, 2000);
    window.addEventListener("pagehide", save);
    return () => { window.clearInterval(timer); window.removeEventListener("pagehide", save); save(); };
    save();
  }, [current, pos, queueLength, orderVersion, queueShuffle, mode.shuffle]);

  // 今の曲を、今の位置から読み込み直す（通信が止まった・切れたとき）。resume が真なら、読み込めたら鳴らす。
  // 同じ音源の URL のまま読み込み直すので、新しい通信で取り直す
  const reloadActive = useCallback((resume: boolean) => {
    const audio = audioRef.current;
    const src = audio?.getAttribute("src");
    if (!audio || !src || posRef.current < 0) return;
    const position = restorePosition.current ?? audio.currentTime;
    resetMix(); // 曲送りで重ねている途中なら、終わらせる（前の曲は、画面ではもう流れていない）
    restorePosition.current = position; // 読み込めたら（onLoadedMetadata）、この位置へ動かす
    wantsPlayback.current = resume;
    setError(null);
    setReconnecting(true);
    audio.load();
    if (resume) {
      audio.play().catch((e: unknown) => {
        // 読み込み直しの失敗は、onError の予約で試し直す。ここでは、ほかの理由で断られたときだけ止める
        if (e instanceof DOMException && e.name === "NotAllowedError" &&
            audioRef.current === audio && audio.getAttribute("src") === src) {
          cancelRecover();
          wantsPlayback.current = false;
          setIsPlaying(false);
          setError(t("player.errorPlay"));
        }
      });
    }
  }, [cancelRecover, resetMix]);

  // 読み込みに失敗したとき：間を空けて、決めた回数まで読み込み直す（同じ曲のあいだは回数を引き継ぐ）
  const scheduleRecover = useCallback((audio: HTMLAudioElement, resume: boolean, immediate = false) => {
    const src = audio.getAttribute("src");
    if (!src) return;
    const cur = recoverRef.current;
    const same = cur?.src === src;
    const tries = same ? cur.tries : 0;
    const delay = recoverDelay(tries);
    // 読み込み直しをやめて止め、理由に合ったエラーを出す
    const giveUp = (failure: LoadFailure) => {
      cancelRecover();
      wantsPlayback.current = false;
      audio.pause();
      setIsPlaying(false);
      setError(t(FAILURE_MESSAGE[failure]));
    };
    const stillThisSource = () => audioRef.current === audio && audio.getAttribute("src") === src;
    if (delay === null) {
      // 決めた回数を試しても直らなかった：サーバーに尋ねて、理由を決めてから出す（尋ねているあいだは「再接続しています…」のまま）
      cancelRecover();
      setReconnecting(true);
      void probeSource(src).then((probe) => {
        if (!stillThisSource() || recoverRef.current) return; // そのあいだに別の曲へ移った・読み込み直しを始めた
        setReconnecting(false);
        giveUp(classifyLoadFailure(probe, navigator.onLine !== false));
      });
      return;
    }
    // この曲で初めての失敗なら、サーバーに尋ねる。ファイルが無いと答えたら、試し直しても直らないので、すぐ知らせる
    if (!same) {
      void probeSource(src).then((probe) => {
        if (recoverRef.current?.src !== src || !stillThisSource()) return;
        if (classifyLoadFailure(probe, navigator.onLine !== false) === "missing") giveUp("missing");
      });
    }
    if (cur?.timer != null) window.clearTimeout(cur.timer);
    setError(null);
    setReconnecting(true);
    const job: NonNullable<typeof recoverRef.current> = { src, tries: tries + 1, resume: same ? cur.resume : resume, timer: null };
    const retry = () => {
      if (recoverRef.current !== job || audioRef.current?.getAttribute("src") !== src) return;
      if (navigator.onLine === false) return; // 通信が戻ったとき（online）に試す
      job.timer = null;
      reloadActive(job.resume);
    };
    recoverRef.current = job;
    if (immediate) retry();
    else job.timer = window.setTimeout(retry, delay);
  }, [cancelRecover, reloadActive]);

  // 見回り：鳴らしているはずなのに再生位置が進まなければ、読み込み直す（曲送りの直後に 0:00 のまま止まるなど）
  useEffect(() => {
    let state: StallState | null = null;
    const timer = window.setInterval(() => {
      const audio = audioRef.current;
      const key = audio?.getAttribute("src") ?? "";
      const job = recoverRef.current;
      // エラー後の読み込み直しも、応答もエラーも来なければ次の試行に進める。
      const active = !!audio && !!key && posRef.current >= 0 && !audio.ended &&
        (job ? job.timer === null : !audio.paused);
      const step = stallStep(state, { key, time: audio?.currentTime ?? 0, now: performance.now(), active, online: navigator.onLine !== false });
      state = step.state;
      if (step.reload && audio) {
        state = null;
        scheduleRecover(audio, job?.resume ?? true, !job);
      }
    }, 1000);
    // 通信が戻ったら、待たずに立て直す
    const online = () => {
      const audio = audioRef.current;
      if (!audio || posRef.current < 0) return;
      const job = recoverRef.current;
      if (job && audio.getAttribute("src") === job.src) {
        if (job.timer !== null) window.clearTimeout(job.timer);
        job.timer = null;
        reloadActive(job.resume);
      } else if (!audio.paused && !audio.ended && audio.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) {
        reloadActive(true);
      }
    };
    window.addEventListener("online", online);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", online);
      const pending = recoverRef.current?.timer;
      if (pending != null) window.clearTimeout(pending);
    };
  }, [reloadActive, scheduleRecover]);

  // 再生／一時停止。何も読み込んでいなければ、画面が渡した並びの先頭から流す
  // （シャッフルがオンなら、どの曲から始まるかもばらばらにする）
  const pause = useCallback(() => {
    wantsPlayback.current = false;
    if (recoverRef.current) recoverRef.current.resume = false; // 読み込み直しは続けるが、直っても鳴らさない
    resetMix(); // 曲のつなぎの途中なら、取りやめてから止める
    cancelFx(); // つなぎ終えたあとに残っている効果音も止める（止めたのに「ドン」やこだまが鳴り続けない）
    audioRef.current?.pause();
    setIsPlaying(false); // 次の曲を鳴らす前に止めたときは「停止」の出来事が来ないので、ここでも表示を合わせる
  }, [resetMix]);

  const toggle = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (posRef.current < 0) {
      const n = idleRef.current.length;
      if (n > 0) playQueue(idleRef.current, modeRef.current.shuffle ? Math.floor(Math.random() * n) : 0);
      return;
    }
    // 読み込みに失敗した曲は、そのまま鳴らそうとしても鳴らないので、今の位置から読み込み直して鳴らす
    if (audio.error || (audio.paused && (recoverRef.current || error))) {
      cancelRecover();
      reloadActive(true);
      return;
    }
    if (audio.paused) {
      wantsPlayback.current = true;
      if (restorePosition.current !== null && audio.readyState >= HTMLMediaElement.HAVE_METADATA) {
        audio.currentTime = clampSeek(restorePosition.current, audio.duration);
        restorePosition.current = null;
      }
      const src = audio.getAttribute("src");
      audio.play().catch((e: unknown) => {
        if (e instanceof DOMException && e.name === "AbortError") return;
        if (audioRef.current === audio && audio.getAttribute("src") === src && !audio.error) {
          setError(t("player.errorPlay"));
        }
      });
    } else {
      pause();
    }
  }, [cancelRecover, error, pause, playQueue, reloadActive]);

  const seek = useCallback((sec: number) => {
    const audio = audioRef.current;
    if (!audio || posRef.current < 0) return;
    resetMix(); // 次の曲を重ねている途中なら、やめて、今の曲の中で動かす
    if (attemptRef.current) attemptRef.current.sample = undefined;
    const position = clampSeek(sec, audio.duration);
    noteSeek(audio, position); // 曲の終わり近くへ動かしたとき、すぐには次の曲を重ね始めないように
    audio.currentTime = position;
    setElapsed(audio.currentTime);
  }, [noteSeek, resetMix]);

  // 今の位置から前後へ（画面の秒数は少し遅れて届くので、再生器の位置から数える）
  const seekBy = useCallback((delta: number) => seek((audioRef.current?.currentTime ?? 0) + delta), [seek]);

  // 次の曲（すべてリピートなら、最後の次は最初へ）
  const next = useCallback(() => {
    const target = stepOrder(posRef.current, orderRef.current.length, 1, modeRef.current.repeat === "all");
    if (target !== null && !crossfadeAt(target, false)) loadAt(target);
  }, [crossfadeAt, loadAt]);

  // 前の曲。少しでも聴き進めていれば、まずその曲の頭に戻す（一般的な音楽プレーヤーと同じ動き）
  const prev = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || posRef.current < 0) return;
    const target = stepOrder(posRef.current, orderRef.current.length, -1, modeRef.current.repeat === "all");
    const action = previousAction(audio.currentTime, target);
    if (action.kind === "restart") seek(0);
    else if (!crossfadeAt(action.pos, false, true)) loadAt(action.pos); // つなぎがオンなら、重ねながら前の曲へ戻る
  }, [crossfadeAt, loadAt, seek]);

  // スワイプで前の曲に戻すときは、今の再生位置にかかわらずキューの前へ移る。
  const previousTrack = useCallback(() => {
    const target = previousTrackPosition(posRef.current, orderRef.current.length, modeRef.current.repeat);
    if (target !== null && !crossfadeAt(target, false, true)) loadAt(target);
  }, [crossfadeAt, loadAt]);

  const setVolume = useCallback((v: number) => setVolumeState(Math.max(0, Math.min(1, v))), []);

  // シャッフルの切り替え。今の曲はそのまま流し、そのあとの順番だけを作り直す
  const toggleShuffle = useCallback(() => {
    const on = !(queueShuffleRef.current ?? modeRef.current.shuffle);
    queueShuffleRef.current = null;
    modeRef.current = { ...modeRef.current, shuffle: on };
    setQueueShuffle(null);
    setMode((m) => ({ ...m, shuffle: on }));
    const length = queueRef.current.length;
    if (length === 0) return;
    const at = posRef.current >= 0 ? orderRef.current[posRef.current] : 0;
    orderRef.current = on ? shuffledOrder(length, at) : straightOrder(length);
    if (posRef.current >= 0) {
      posRef.current = orderRef.current.indexOf(at);
      setPos(posRef.current);
    }
  }, []);

  const cycleRepeat = useCallback(() => setMode((m) => ({ ...m, repeat: nextRepeat(m.repeat) })), []);

  // これから流れる曲（今の曲の次から、順番どおり）
  const upcoming = useCallback(
    () =>
      orderRef.current
        .slice(posRef.current + 1)
        .map((i, k) => ({ item: queueRef.current[i], pos: posRef.current + 1 + k, id: i })),
    [],
  );

  const playAt = useCallback((p: number) => loadAt(p), [loadAt]);

  const move = useCallback((id: number, target: number, after: boolean) => {
    const moved = moveInOrder(orderRef.current, posRef.current, id, target, after);
    if (moved === orderRef.current) return;
    orderRef.current = moved;
    pickedRef.current.add(queueRef.current[id]);
    setOrderVersion((version) => version + 1);
  }, []);

  const clearUpcoming = useCallback(() => {
    if (posRef.current < 0 || posRef.current >= orderRef.current.length - 1) return;
    const rest = dropUpcoming(queueRef.current, orderRef.current, posRef.current);
    queueRef.current = rest.queue;
    orderRef.current = rest.order;
    setQueueLength(rest.queue.length);
    setOrderVersion((version) => version + 1);
  }, []);

  // キューに曲を足す。next が真なら今の曲のすぐ後（並べた順のまま）、偽なら最後。
  // 何も流れていなければ、足した曲だけで流し始める
  const enqueue = useCallback(
    (items: QueueItem[], next: boolean) => {
      if (items.length === 0) return;
      if (posRef.current < 0) {
        playQueue(items, 0);
        return;
      }
      const base = queueRef.current.length;
      queueRef.current = [...queueRef.current, ...items];
      for (const item of items) pickedRef.current.add(item);
      const added = items.map((_, k) => base + k);
      if (next) {
        orderRef.current = insertAfter(orderRef.current, posRef.current, added);
      } else {
        orderRef.current = [...orderRef.current, ...added];
      }
      setQueueLength(queueRef.current.length);
    },
    [playQueue],
  );
  const playNext = useCallback((items: QueueItem[]) => enqueue(items, true), [enqueue]);
  const addToQueue = useCallback((items: QueueItem[]) => enqueue(items, false), [enqueue]);

  const requestQueue = useCallback((items: QueueItem[], start: number, order?: "straight" | "shuffle") => {
    if (!items.length) return;
    // 尋ねるのは、置き換えると自分で組んだ順番が消えるときだけ。それ以外は、選んだ曲をすぐ流す
    if (posRef.current >= 0 && hasHandPicked(queueRef.current, orderRef.current, posRef.current, pickedRef.current)) {
      setPendingQueue({ items, start, order });
    } else playQueue(items, start, order);
  }, [playQueue]);

  function resolveQueue(choice: "replace" | "next" | "append") {
    if (!pendingQueue) return;
    const { items, start, order } = pendingQueue;
    setPendingQueue(null);
    if (choice === "replace") {
      playQueue(items, start, order);
      return;
    }
    // 選んだ曲から先を追加する。シャッフルの場合も、指定した曲を先頭にする。
    const shuffled = order === "shuffle" || (order === undefined && modeRef.current.shuffle);
    const selected = shuffled ? shuffledOrder(items.length, start).map((index) => items[index]) : items.slice(start);
    if (choice === "next") playNext(selected);
    else addToQueue(selected);
  }

  const forget = useCallback((id: string) => {
    const audio = audioRef.current;
    const playingId = posRef.current >= 0 ? queueRef.current[orderRef.current[posRef.current]]?.id : undefined;
    // 同じ曲がキューに何度入っていても、すべて外す（後ろから外すと、前の添字がずれない）
    for (let i = queueRef.current.length - 1; i >= 0; i -= 1) {
      if (queueRef.current[i].id !== id) continue;
      const playing = posRef.current >= 0 ? orderRef.current[posRef.current] : -1;
      queueRef.current = queueRef.current.filter((_, k) => k !== i);
      orderRef.current = withoutFromOrder(orderRef.current, i);
      if (playing !== i) {
        // 流れている曲の位置は、外した曲のぶん前に詰める
        const now = playing > i ? playing - 1 : playing;
        posRef.current = now >= 0 ? orderRef.current.indexOf(now) : -1;
      }
    }
    setQueueLength(queueRef.current.length);
    if (playingId !== id || !audio) {
      setPos(posRef.current);
      return;
    }
    // 流れていた曲そのものを外したときは、止める
    attemptRef.current = null;
    wantsPlayback.current = false;
    cancelRecover();
    setError(null);
    resetMix();
    releaseAudio(audio);
    posRef.current = -1;
    setPos(-1);
    setCurrent(null);
    setCurrentSrc("");
    setIsPlaying(false);
    setElapsed(0);
  }, [cancelRecover, resetMix]);

  // 鳴らして、断られたときだけエラーを出す。止めた・曲を替えたことによる取り消し（AbortError）や、
  // そのあいだに別の曲へ替わったときの失敗は、エラーにしない（鳴っている曲に、間違ったエラーが残るため）
  function playOrReport(audio: HTMLAudioElement | null) {
    if (!audio) return;
    const src = audio.getAttribute("src");
    audio.play().catch((e: unknown) => {
      if (e instanceof DOMException && e.name === "AbortError") return;
      if (audioRef.current === audio && audio.getAttribute("src") === src && !audio.error) setError(t("player.errorPlay"));
    });
  }

  // 曲の終わり：1 曲リピートならもう一度。そうでなければ次へ。最後の曲なら、頭に戻して止まる
  function onEnded() {
    attemptRef.current = null;
    if (finishMix()) return; // 次の曲を重ねている途中で前の曲が終わった：そのまま次の曲に切り替える
    const { repeat } = modeRef.current;
    if (repeat === "one") {
      seek(0);
      playOrReport(audioRef.current);
      return;
    }
    const target = stepOrder(posRef.current, orderRef.current.length, 1, repeat === "all");
    if (target === null) {
      setIsPlaying(false);
      seek(0);
    } else {
      loadAt(target);
    }
  }

  function stopSampling() {
    if (attemptRef.current) attemptRef.current.sample = undefined;
  }

  function onTimeUpdate(audio: HTMLAudioElement) {
    setElapsed(audio.currentTime);
    if (preferences.transition && modeRef.current.repeat !== "one" && !audio.ended && Number.isFinite(audio.duration)) {
      const target = stepOrder(posRef.current, orderRef.current.length, 1, modeRef.current.repeat === "all");
      if (target !== null) crossfadeAt(target, true);
    }
    const attempt = attemptRef.current;
    if (!attempt || attempt.listen.counted || audio.seeking || (audio.paused && !audio.ended)) return;
    const sample = { pos: audio.currentTime, at: performance.now() };
    const last = attempt.sample;
    attempt.sample = sample;
    if (!last) return;
    attempt.heard += heardDelta(last.pos, sample.pos, (sample.at - last.at) / 1000, audio.playbackRate);
    if (attempt.heard < listenThreshold(audio.duration)) return;
    attempt.listen = { ...attempt.listen, counted: true };
    void saveListen(attempt.listen);
  }

  // キーボード操作（入力欄や、キーボードで選んだボタンを操作中のときは、そちらを優先する）
  //   スペース：再生／一時停止　← →：5 秒戻る／進む　⌘← ⌘→（Windows は Ctrl）：前の曲／次の曲
  const keysRef = useRef({ toggle, next, prev, seek });
  keysRef.current = { toggle, next, prev, seek };
  useEffect(() => {
    // 最後の操作がマウス（ポインター）だったか。Windows の WebView（Chromium）は、マウスで押したボタンにフォーカスを残すので、
    // そのあとスペースを押すと、再生／一時停止ではなく、そのボタン（シャッフルなど）がもう一度押されてしまう。
    // マウスで押したボタンにフォーカスがあるだけなら、スペースは再生／一時停止にする。
    // キーボード（Tab）でボタンに移ってきたときだけ、スペースでそのボタンを押す（キーボードだけで使う人の操作は残す）
    let pointerLast = false;
    const onPointer = () => { pointerLast = true; };
    const onTab = (e: KeyboardEvent) => { if (e.key === "Tab") pointerLast = false; };
    window.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("keydown", onTab, true);
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (isGamePlaying()) return; // クイズの出題中は、キーでメインのプレーヤーを動かさない
      if (e.repeat && (e.code === "Space" || e.metaKey || e.ctrlKey)) return; // 曲送りは、押し続けても 1 曲だけ
      if (e.altKey) return; // Alt＋← → は、ページの戻る・進むに使う
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || el.closest("input, textarea, select, [role='slider'], [role='menu'], [role='combobox']"))) return;
      // 小さな窓（曲の情報など）が開いているあいだは、裏の操作をしない
      if (document.querySelector("[aria-modal='true']")) return;
      const k = keysRef.current;
      const mod = e.metaKey || e.ctrlKey;
      if (e.code === "Space" && (!el?.closest("button, summary") || pointerLast)) {
        e.preventDefault();
        k.toggle();
      } else if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        // 表の行など、矢印キーを使う場所にはフォーカスが無いので、ここで受け取ってよい
        e.preventDefault();
        const dir = e.key === "ArrowRight" ? 1 : -1;
        if (mod) {
          if (dir === 1) k.next();
          else k.prev();
        } else {
          k.seek((audioRef.current?.currentTime ?? 0) + dir * SEEK_STEP_SEC);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("keydown", onTab, true);
    };
  }, []);

  const duration = mediaDuration > 0 ? mediaDuration : (current?.durationSec ?? 0);
  const hasNext = pos >= 0 && stepOrder(pos, queueLength, 1, mode.repeat === "all") !== null;

  // OS のメディア操作（⏯ キーやコントロールセンター）からも操作できるようにする
  useMediaSession({
    audio: audioRef,
    current,
    playing: isPlaying,
    hasNext,
    handlers: {
      play: () => {
        if (posRef.current >= 0) playOrReport(audioRef.current);
      },
      pause,
      stop: () => {
        pause();
        seek(0);
      },
      next,
      prev,
      seek,
    },
  });

  const clearError = useCallback(() => setError(null), []);

  // 中身が変わったときだけ新しい値にする（変わっていないのに使う側が描き直されないように）
  const value: Player = useMemo(
    () => ({
      current,
      isPlaying,
      error,
      reconnecting,
      hasPrev: pos >= 0,
      hasPreviousTrack: previousTrackPosition(pos, queueLength, mode.repeat) !== null,
      hasNext,
      shuffle: queueShuffle ?? mode.shuffle,
      repeat: mode.repeat,
      playQueue,
      requestQueue,
      restoreQueue,
      setIdleQueue,
      toggle,
      pause,
      next,
      prev,
      previousTrack,
      seek,
      seekBy,
      setVolume,
      toggleShuffle,
      cycleRepeat,
      upcoming,
      clearUpcoming,
      playAt,
      move,
      playNext,
      addToQueue,
      forget,
      clearError,
      autoMix: preferences.transition,
      mixMode: mixModeOf(preferences),
      setMixMode,
    }),
    // queueLength はキューの中身が変わったことを、キューの一覧に知らせるために入れている
    [current, isPlaying, error, reconnecting, pos, queueLength, hasNext, mode, queueShuffle, playQueue, requestQueue, restoreQueue, setIdleQueue, toggle, pause, next, prev, previousTrack, seek, seekBy, setVolume, toggleShuffle, cycleRepeat, upcoming, clearUpcoming, playAt, move, orderVersion, playNext, addToQueue, forget, clearError, preferences, setMixMode],
  );
  const live: PlayerLive = useMemo(() => ({ elapsed, duration, volume }), [elapsed, duration, volume]);

  // 先読み中やフェードアウト中の音声は、曲名・再生位置・履歴の表示には使わない。
  const audioEvents: AudioHTMLAttributes<HTMLAudioElement> = {
    onPlay: (e) => {
      if (e.currentTarget !== audioRef.current || e.currentTarget.paused) return;
      // 今の曲の再生器は、消音にしない（消音は次の曲の先読みだけ。どこかで外し忘れても、音が出ないままにしない）
      if (e.currentTarget.muted) e.currentTarget.muted = false;
      wantsPlayback.current = true;
      setIsPlaying(true);
    },
    onPlaying: (e) => {
      if (e.currentTarget !== audioRef.current) return;
      // 見回りで読み込み直した場合も、鳴り始めたら表示を消す。
      cancelRecover();
      setError(null);
      onPlaying(e.currentTarget);
    },
    onCanPlay: (e) => {
      const audio = e.currentTarget;
      // 一時停止のまま読み込み直した場合には playing が来ない。
      if (audio === audioRef.current && audio.paused && !recoverRef.current?.resume) cancelRecover();
    },
    onPause: (e) => {
      if (e.currentTarget !== audioRef.current || !e.currentTarget.paused) return;
      if (e.currentTarget.ended && mixPending()) return; // 曲の終わりの「停止」。重ねている次の曲は止めない（onEnded で引き継ぐ）
      resetMix();
      setIsPlaying(false);
      stopSampling();
    },
    onSeeking: (e) => { if (e.currentTarget === audioRef.current) stopSampling(); },
    onWaiting: (e) => { if (e.currentTarget === audioRef.current) stopSampling(); },
    onEnded: (e) => { if (e.currentTarget === audioRef.current && e.currentTarget.ended) onEnded(); },
    onTimeUpdate: (e) => { if (e.currentTarget === audioRef.current) onTimeUpdate(e.currentTarget); },
    onLoadedMetadata: (e) => {
      const audio = e.currentTarget;
      if (audio === audioRef.current && restorePosition.current !== null) {
        // 読み込みの途中で、長さを 0 と知らせてくる環境がある。0 のときは長さが分からないものとして、位置を頭に戻さない
        audio.currentTime = clampSeek(restorePosition.current, audio.duration > 0 ? audio.duration : NaN);
        restorePosition.current = null;
      }
      if (audio === audioRef.current && Number.isFinite(audio.duration)) setMediaDuration(audio.duration);
    },
    onError: (e) => {
      const audio = e.currentTarget;
      if (audio !== audioRef.current || posRef.current < 0) return;
      const resume = wantsPlayback.current;
      resetMix();
      stopSampling();
      setIsPlaying(false);
      // 通信が遅い・切れたことによる失敗もあるので、時間を置いて読み込み直す（直れば、エラーの表示を消して続きから鳴らす）
      scheduleRecover(audio, resume);
    },
  };

  return (
    <PlayerContext.Provider value={value}>
      <PlayerLiveContext.Provider value={live}>{children}</PlayerLiveContext.Provider>
      {/* Web Audio に接続する再生器と通常再生用の再生器は、それぞれ曲間を重ねられるよう 2 つずつ持つ。 */}
      <audio ref={firstFxRef} preload="none" data-player-deck="" {...audioEvents} />
      <audio ref={secondFxRef} preload="none" data-player-deck="" {...audioEvents} />
      <audio ref={bindFirstDirect} preload="none" data-player-deck="" {...audioEvents} />
      <audio ref={secondDirectRef} preload="none" data-player-deck="" {...audioEvents} />
      {pendingQueue && createPortal(
        <div className="modal-backdrop" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setPendingQueue(null);
        }}>
          <div className="modal queue-choice" role="dialog" aria-modal="true" aria-labelledby="queue-choice-title" aria-describedby="queue-choice-description">
            <h2 className="modal-title" id="queue-choice-title">{t("queueChoice.title")}</h2>
            <p className="queue-choice-description" id="queue-choice-description">
              {t("queueChoice.description")}
            </p>
            <div className="queue-choice-options">
              <button type="button" className="queue-choice-option" onClick={() => resolveQueue("replace")}>
                <strong>{t("queueChoice.replace")}</strong><span>{t("queueChoice.replaceNote")}</span>
              </button>
              <button type="button" className="queue-choice-option" onClick={() => resolveQueue("next")}>
                <strong>{t("queueChoice.next")}</strong><span>{t("queueChoice.nextNote")}</span>
              </button>
              <button type="button" className="queue-choice-option" onClick={() => resolveQueue("append")}>
                <strong>{t("queueChoice.append")}</strong><span>{t("queueChoice.appendNote")}</span>
              </button>
            </div>
            <div className="modal-actions">
              <button ref={queueCancelRef} type="button" className="btn" onClick={() => setPendingQueue(null)}>{t("common.cancel")}</button>
            </div>
            <OverlayScrollbar />
          </div>
        </div>, document.body,
      )}
    </PlayerContext.Provider>
  );
}

// 画面から再生を操作する
export function usePlayer(): Player {
  const player = useContext(PlayerContext);
  if (!player) throw new Error("usePlayer は PlayerProvider の中で使ってください");
  return player;
}

// 再生位置・曲の長さ・音量を読む（プレーヤーのシークバーや音量など、それを見せる所だけで使う）
export function usePlayerLive(): PlayerLive {
  return useContext(PlayerLiveContext);
}
