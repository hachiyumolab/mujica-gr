import { useEffect, useLayoutEffect, useRef } from "react";
import type { RefObject } from "react";
import type { Track } from "./mujica";

type Action = "play" | "pause" | "stop" | "nexttrack" | "previoustrack";
type Actions = Record<Action, () => void>;

type Props = {
  audio: RefObject<HTMLAudioElement | null>;
  track?: Track;
  artwork?: string;
  playing: boolean;
  hasNext: boolean;
  actions: Actions;
};

export function useMediaSession({ audio, track, artwork, playing, hasNext, actions }: Props) {
  const handlers = useRef(actions);
  useLayoutEffect(() => { handlers.current = actions; });
  const active = !!track;

  useEffect(() => {
    const session = navigator.mediaSession;
    if (!session?.setActionHandler || !active) return;

    // WebView は操作ごとに対応状況が異なる。使える操作だけを登録する。
    const supported: Action[] = [];
    const requested: Action[] = ["play", "pause", "stop", "previoustrack"];
    if (hasNext) requested.push("nexttrack");
    for (const name of requested) {
      try {
        session.setActionHandler(name, () => handlers.current[name]());
        supported.push(name);
      } catch { /* この操作は端末がサポートしていない。 */ }
    }
    return () => {
      for (const name of supported) session.setActionHandler(name, null);
    };
  }, [active, hasNext]);

  useEffect(() => {
    const session = navigator.mediaSession;
    if (!session || typeof MediaMetadata === "undefined" || !track) return;
    session.metadata = new MediaMetadata({
      title: track.title ?? "曲名なし",
      artist: track.artist ?? "",
      album: track.album ?? "",
      artwork: artwork ? [{ src: artwork }] : [],
    });
    return () => { session.metadata = null; };
  }, [track, artwork]);

  useEffect(() => {
    const session = navigator.mediaSession;
    if (!session || !active) return;
    session.playbackState = playing ? "playing" : "paused";
    return () => { session.playbackState = "none"; };
  }, [active, playing]);

  useEffect(() => {
    const session = navigator.mediaSession;
    const element = audio.current;
    if (!session?.setPositionState || !element || !track) return;

    // OS が再生位置を補間するため、曲長・シーク・再生状態が変わったときに同期する。
    function syncPosition() {
      if (!element) return;
      const { duration, currentTime, playbackRate } = element;
      if (Number.isFinite(duration) && duration > 0 && Number.isFinite(currentTime) &&
        Number.isFinite(playbackRate) && playbackRate !== 0) {
        session.setPositionState({ duration, position: Math.max(0, Math.min(currentTime, duration)), playbackRate });
      } else {
        session.setPositionState();
      }
    }

    const events = ["loadedmetadata", "durationchange", "seeked", "playing", "pause", "ratechange", "ended", "emptied"];
    syncPosition();
    for (const event of events) element.addEventListener(event, syncPosition);
    return () => {
      for (const event of events) element.removeEventListener(event, syncPosition);
      session.setPositionState();
    };
  }, [audio, track]);
}
