// 再生の中心。<audio> 要素と再生キュー（これから流す曲の並び）を、アプリ全体で 1 つだけ持つ。
// 画面（ライブラリなど）の中に置くと、別の画面へ移ったときに一緒に消えて音が止まってしまうため、
// App の一番外側に置き、どの画面からも usePlayer() で操作する。
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { nextIndex, prevIndex } from "../screens/playback";
import { useMediaSession } from "./useMediaSession";

// キューの 1 曲分。src は再生する直前に呼ぶ（デモの無音データなどを、必要になったときだけ作るため）。
export type QueueItem = {
  id: string;
  title: string;
  artist: string;
  album: string;
  durationSec: number;
  art: string | null; // ジャケットの URL（無ければ null）
  src: () => string;
};

type Player = {
  current: QueueItem | null; // 今の曲（何も読み込んでいなければ null）
  isPlaying: boolean;
  elapsed: number; // 再生位置（秒）
  duration: number; // 曲の長さ（秒）。音声から分かればそちらを優先する
  volume: number; // 0〜1
  error: string | null;
  hasPrev: boolean;
  hasNext: boolean;
  playQueue: (items: QueueItem[], start: number) => void; // 並びを差し替えて、start 番目から流す
  setIdleQueue: (items: QueueItem[]) => void; // 何も流れていないとき、再生ボタンで流す並び
  toggle: () => void;
  next: () => void;
  prev: () => void;
  seek: (sec: number) => void;
  setVolume: (v: number) => void;
  forget: (id: string) => void; // ライブラリから外した曲を、キューからも外す（流れていれば止める）
  clearError: () => void;
};

const PlayerContext = createContext<Player | null>(null);

const VOLUME_KEY = "mujica.volume"; // 音量は端末ごとに覚えておく
const RESTART_SEC = 3; // 「前の曲」を押したとき、ここより進んでいれば曲の頭に戻すだけにする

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

export function PlayerProvider({ children }: { children: ReactNode }) {
  const audioRef = useRef<HTMLAudioElement>(null);
  // キューと位置は、曲の終わり（onEnded）など古い描画のままの関数からも最新を読めるよう ref に持つ
  const queueRef = useRef<QueueItem[]>([]);
  const indexRef = useRef(-1);
  const idleRef = useRef<QueueItem[]>([]);
  const blobRef = useRef<string | null>(null); // デモ用に作った URL（次の曲に移るときに捨てる）

  const [current, setCurrent] = useState<QueueItem | null>(null);
  const [index, setIndex] = useState(-1);
  const [queueLength, setQueueLength] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [mediaDuration, setMediaDuration] = useState(0);
  const [volume, setVolumeState] = useState(loadVolume);
  const [error, setError] = useState<string | null>(null);

  // 音量は音声要素に反映し、次に開いたときのために覚えておく
  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = volume;
    try {
      window.localStorage.setItem(VOLUME_KEY, String(volume));
    } catch {
      // 保存できない環境では、この回だけの音量として使う
    }
  }, [volume]);

  // キューの i 番目を読み込んで、頭から流す
  const load = useCallback((i: number) => {
    const audio = audioRef.current;
    const item = queueRef.current[i];
    if (!audio || !item) return;
    indexRef.current = i;
    setIndex(i);
    setCurrent(item);
    setElapsed(0);
    setMediaDuration(0);
    setError(null);
    const src = item.src();
    if (blobRef.current && blobRef.current !== src) URL.revokeObjectURL(blobRef.current);
    blobRef.current = src.startsWith("blob:") ? src : null;
    audio.src = src;
    audio.play().catch((e: unknown) => {
      // 続けて曲を送ったときの「前の読み込みを取り消した」は失敗ではない
      if (e instanceof DOMException && e.name === "AbortError") return;
      setIsPlaying(false);
      setError("再生できませんでした。接続先と曲の状態を確かめてください。");
    });
  }, []);

  const playQueue = useCallback(
    (items: QueueItem[], start: number) => {
      queueRef.current = items;
      setQueueLength(items.length);
      load(start);
    },
    [load],
  );

  const setIdleQueue = useCallback((items: QueueItem[]) => {
    idleRef.current = items;
  }, []);

  // 再生／一時停止。何も読み込んでいなければ、画面が渡した並びの先頭から流す
  const toggle = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (indexRef.current < 0) {
      if (idleRef.current.length > 0) playQueue(idleRef.current, 0);
      return;
    }
    if (audio.paused) {
      audio.play().catch(() => setError("再生できませんでした。"));
    } else {
      audio.pause();
    }
  }, [playQueue]);

  const next = useCallback(() => {
    const target = nextIndex(indexRef.current, queueRef.current.length);
    if (target !== null) load(target);
  }, [load]);

  const seek = useCallback((sec: number) => {
    const audio = audioRef.current;
    if (!audio || indexRef.current < 0) return;
    audio.currentTime = Math.max(0, sec);
    setElapsed(audio.currentTime);
  }, []);

  // 前の曲。少しでも聴き進めていれば、まずその曲の頭に戻す（一般的な音楽プレーヤーと同じ動き）
  const prev = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || indexRef.current < 0) return;
    const target = prevIndex(indexRef.current, queueRef.current.length);
    if (audio.currentTime > RESTART_SEC || target === null) {
      seek(0);
      return;
    }
    load(target);
  }, [load, seek]);

  const setVolume = useCallback((v: number) => setVolumeState(Math.max(0, Math.min(1, v))), []);

  const forget = useCallback((id: string) => {
    const audio = audioRef.current;
    const playingNow = queueRef.current[indexRef.current]?.id === id;
    queueRef.current = queueRef.current.filter((t) => t.id !== id);
    setQueueLength(queueRef.current.length);
    if (!playingNow || !audio) {
      // 流れている曲の位置は、外した曲のぶん前に詰める
      const at = queueRef.current.findIndex((t) => t.id === current?.id);
      indexRef.current = at;
      setIndex(at);
      return;
    }
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
    indexRef.current = -1;
    setIndex(-1);
    setCurrent(null);
    setIsPlaying(false);
    setElapsed(0);
  }, [current]);

  // 曲の終わり：キューの次へ。最後の曲なら、頭に戻して止まる
  function onEnded() {
    const target = nextIndex(indexRef.current, queueRef.current.length);
    if (target === null) {
      setIsPlaying(false);
      seek(0);
    } else {
      load(target);
    }
  }

  // スペースキーで再生／一時停止（入力欄やボタンを操作中のときは、そちらを優先する）
  const toggleRef = useRef(toggle);
  toggleRef.current = toggle;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "Space" || e.repeat) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || el.closest("input, textarea, select, button, [role='slider']"))) return;
      e.preventDefault();
      toggleRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const duration = mediaDuration > 0 ? mediaDuration : (current?.durationSec ?? 0);
  const hasNext = index >= 0 && index + 1 < queueLength;

  // OS のメディア操作（⏯ キーやコントロールセンター）からも操作できるようにする
  useMediaSession({
    audio: audioRef,
    current,
    playing: isPlaying,
    hasNext,
    handlers: {
      play: () => {
        if (indexRef.current >= 0) audioRef.current?.play().catch(() => setError("再生できませんでした。"));
      },
      pause: () => audioRef.current?.pause(),
      stop: () => {
        audioRef.current?.pause();
        seek(0);
      },
      next,
      prev,
      seek,
    },
  });

  const value: Player = {
    current,
    isPlaying,
    elapsed,
    duration,
    volume,
    error,
    hasPrev: index >= 0,
    hasNext,
    playQueue,
    setIdleQueue,
    toggle,
    next,
    prev,
    seek,
    setVolume,
    forget,
    clearError: () => setError(null),
  };

  return (
    <PlayerContext.Provider value={value}>
      {children}
      {/* 音声の再生は、この要素が受け持つ（画面には出さない） */}
      <audio
        ref={audioRef}
        preload="none"
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onEnded={onEnded}
        onTimeUpdate={(e) => setElapsed(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d)) setMediaDuration(d);
        }}
        onError={() => {
          // src を外したとき（曲を止めたとき）にも呼ばれるので、そのときは知らせない
          if (indexRef.current < 0) return;
          setIsPlaying(false);
          setError("音声を読み込めませんでした（Qi Drive 上のファイルが移動・削除された可能性があります）。");
        }}
      />
    </PlayerContext.Provider>
  );
}

// 画面から再生を操作する
export function usePlayer(): Player {
  const player = useContext(PlayerContext);
  if (!player) throw new Error("usePlayer は PlayerProvider の中で使ってください");
  return player;
}
