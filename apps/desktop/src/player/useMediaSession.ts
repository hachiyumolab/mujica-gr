// OS のメディア操作（キーボードの ⏯ キー、macOS のコントロールセンターの「再生中」など）とつなぐ。
// ブラウザ標準の Media Session API を使う。WebView によって使える操作が違うので、使えるものだけ登録する。
import { useEffect, useLayoutEffect, useRef } from "react";
import type { RefObject } from "react";
import type { QueueItem } from "./PlayerContext";
import { isGamePlaying } from "../game/gamePlaying";

type Action = "play" | "pause" | "stop" | "nexttrack" | "previoustrack" | "seekto";

type Handlers = {
  play: () => void;
  pause: () => void;
  stop: () => void;
  next: () => void;
  prev: () => void;
  seek: (sec: number) => void;
};

type Props = {
  audio: RefObject<HTMLAudioElement | null>;
  current: QueueItem | null;
  playing: boolean;
  hasNext: boolean;
  handlers: Handlers;
};

export function useMediaSession({ audio, current, playing, hasNext, handlers }: Props) {
  // 操作の関数は描画のたびに変わるので、最新を ref に持っておく（登録し直さずに済むように）
  const latest = useRef(handlers);
  useLayoutEffect(() => {
    latest.current = handlers;
  });
  const active = current !== null;

  // 操作を登録する（曲があるときだけ。次の曲が無いときは「次へ」を出さない）
  useEffect(() => {
    const session = navigator.mediaSession;
    if (!session?.setActionHandler || !active) return;
    const table: Partial<Record<Action, MediaSessionActionHandler>> = {
      play: () => latest.current.play(),
      pause: () => latest.current.pause(),
      stop: () => latest.current.stop(),
      previoustrack: () => latest.current.prev(),
      seekto: (d) => {
        if (typeof d.seekTime === "number") latest.current.seek(d.seekTime);
      },
    };
    if (hasNext) table.nexttrack = () => latest.current.next();
    const registered: Action[] = [];
    for (const [name, fn] of Object.entries(table) as [Action, MediaSessionActionHandler][]) {
      try {
        // クイズの出題中は、メディアキーでメインのプレーヤーを動かさない
        session.setActionHandler(name, (details) => { if (!isGamePlaying()) fn(details); });
        registered.push(name);
      } catch {
        // この操作は、この WebView では使えない
      }
    }
    return () => {
      for (const name of registered) session.setActionHandler(name, null);
    };
  }, [active, hasNext]);

  // 今の曲の情報（曲名・アーティスト・アルバム・ジャケット）を OS に渡す
  useEffect(() => {
    const session = navigator.mediaSession;
    if (!session || typeof MediaMetadata === "undefined" || !current) return;
    session.metadata = new MediaMetadata({
      title: current.title,
      artist: current.artist,
      album: current.album,
      artwork: current.art ? [{ src: current.art }] : [],
    });
    return () => {
      session.metadata = null;
    };
  }, [current]);

  // 再生中か止まっているかを OS に知らせる。
  // 再生器は 2 つを交互に使い（曲のつなぎ・先読み）、使い終えた方は空にする。iPhone は、そのたびに
  // 「止まった再生器」を見て、ロック画面やコントロールセンターのボタンを ▶ に戻してしまうことがある。
  // そこで、曲が変わったときと、どの再生器の再生・停止・入れ替えのあとにも、今の状態を知らせ直す
  const playingRef = useRef(playing);
  playingRef.current = playing;
  useEffect(() => {
    const session = navigator.mediaSession;
    if (!session || !active) return;
    let timer = 0;
    const apply = () => {
      session.playbackState = playingRef.current ? "playing" : "paused";
    };
    // ほかの再生器の出来事が全部終わってから知らせる（同じ瞬間に古い再生器が「止まった」と言うため）
    const later = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(apply, 0);
    };
    apply();
    // 再生器の出来事は親へ伝わらないので、文書の全体で、伝わる前の段階（capture）で受け取る
    const events = ["play", "playing", "pause", "emptied", "loadstart", "ended"];
    for (const name of events) document.addEventListener(name, later, true);
    return () => {
      window.clearTimeout(timer);
      for (const name of events) document.removeEventListener(name, later, true);
    };
  }, [active, playing, current]);
  // 曲が無くなったら、「何も再生していない」に戻す
  useEffect(() => {
    const session = navigator.mediaSession;
    if (!session || active) return;
    session.playbackState = "none";
  }, [active]);

  // 再生位置を OS に知らせる。OS はその後の位置を自分で進めるので、
  // 長さ・シーク・再生状態が変わったときだけ合わせ直せばよい
  useEffect(() => {
    const session = navigator.mediaSession;
    const element = audio.current;
    if (!session?.setPositionState || !element || !current) return;
    const sync = () => {
      const { duration, currentTime, playbackRate } = element;
      if (Number.isFinite(duration) && duration > 0 && Number.isFinite(currentTime) && playbackRate > 0) {
        session.setPositionState({ duration, position: Math.max(0, Math.min(currentTime, duration)), playbackRate });
      } else {
        session.setPositionState();
      }
    };
    const events = ["loadedmetadata", "durationchange", "seeked", "playing", "pause", "ratechange", "ended", "emptied"];
    sync();
    for (const name of events) element.addEventListener(name, sync);
    return () => {
      for (const name of events) element.removeEventListener(name, sync);
      try {
        session.setPositionState();
      } catch {
        // 位置の消去に対応していない WebView もある
      }
    };
  }, [audio, current]);
}
