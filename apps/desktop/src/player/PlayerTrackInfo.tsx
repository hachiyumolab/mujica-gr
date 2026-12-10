import { useLayoutEffect, useRef } from "react";
import { t } from "../i18n";
import type { CSSProperties } from "react";
import { MarqueeLabel } from "../MarqueeLabel";
import { OverlayScrollbar } from "../OverlayScrollbar";
import { NoteIcon } from "../icons";
import type { SwipeDir, SwipeProgress } from "../swipe";
import type { QueueItem } from "./PlayerContext";
import { TrackArtistLinks, TrackMetadataLink, type OpenTrackDetail } from "./TrackMetadataLink";
import { coverAt } from "../screens/libraryData";

export type TrackSlide = {
  dir: SwipeDir;
  previous: QueueItem;
  previousError: string | null;
  before: SwipeProgress | null;
};

type TrackControls = {
  nowOpen: boolean;
  onReveal: (id: string) => void;
  onToggleNow: () => void;
  onOpenTrackDetail?: OpenTrackDetail;
};

type Props = TrackControls & {
  track: QueueItem | null;
  error: string | null;
  reconnecting: boolean;
  swipe: SwipeProgress | null;
  slide: TrackSlide | null;
  onSlideEnd: (slide: TrackSlide) => void;
};

function dragOffset(progress: SwipeProgress): number {
  return progress.ratio * (progress.dir === "left" ? -32 : 32);
}

function TrackDetails({ track, error, reconnecting, controls }: {
  track: QueueItem | null;
  error: string | null;
  reconnecting?: boolean;
  controls?: TrackControls;
}) {
  const artwork = track?.art ? <img src={coverAt(track.art, 160)} alt="" /> : <NoteIcon />;
  const artLabel = t(controls?.nowOpen ? "player.closeNow" : "player.openNow");
  const open = controls?.onOpenTrackDetail;

  return (
    <>
      {controls ? (
        <button
          type="button"
          className={controls.nowOpen ? "pl-art on" : "pl-art"}
          disabled={!track}
          onClick={controls.onToggleNow}
          aria-pressed={controls.nowOpen}
          aria-label={artLabel}
          title={artLabel}
        >
          {artwork}
        </button>
      ) : <span className="pl-art">{artwork}</span>}
      <div className="pl-meta">
        {track && controls ? (
          <button
            type="button"
            className="pl-title pl-reveal"
            title={t("player.reveal")}
            onClick={() => controls.onReveal(track.id)}
          >
            {/* 長くて切れるときは、自動で横に流して最後まで読めるようにする */}
            <MarqueeLabel text={track.title} className="pl-marquee" auto />
          </button>
        ) : <div className="pl-title"><MarqueeLabel text={track?.title ?? t("player.idle")} className="pl-marquee" auto /></div>}
        {reconnecting ? (
          <div className="pl-sub" role="status">{t("player.reconnecting")}</div>
        ) : error ? (
          <div className="pl-sub pl-error" role={controls ? "alert" : undefined} title={error}>{error}<OverlayScrollbar axis="x" /></div>
        ) : track ? (
          <div className="pl-sub pl-credits">
            {/* 自動で流すのは曲名だけ。アーティストとアルバムまで別々に流れると、同時に動いて落ち着かない（乗せたときだけ流す） */}
            <TrackArtistLinks text={track.artist} oneLine
              onOpen={open && ((name) => open("artist", track.id, name))} />
            <span aria-hidden="true">·</span>
            <TrackMetadataLink kind="album" text={track.album}
              onOpen={open && (() => open("album", track.id))} />
          </div>
        ) : <div className="pl-sub">{t("player.idleHint")}</div>}
      </div>
    </>
  );
}

export function PlayerTrackInfo({ track, error, reconnecting, swipe, slide, onSlideEnd, ...controls }: Props) {
  const currentRef = useRef<HTMLDivElement>(null);
  const outgoingRef = useRef<HTMLDivElement>(null);
  const dragging = !slide ? swipe : null;
  const changedTrack = slide && slide.previous !== track;

  useLayoutEffect(() => {
    if (!slide || !currentRef.current) return;
    if (!currentRef.current.animate || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      onSlideEnd(slide);
      return;
    }

    // 曲が変わったら古いジャケットと曲名を押した向きへ抜き、新しい情報を反対側から入れる。
    // 曲が変わらなければ、いまの情報を元の位置へ戻す。
    const sign = slide.dir === "left" ? -1 : 1;
    const offset = slide.before ? dragOffset(slide.before) : 0;
    const incoming = currentRef.current.animate([
      changedTrack
        ? { transform: `translateX(${-sign * 48}px)`, opacity: 0 }
        : { transform: `translateX(${offset || sign * 18}px)` },
      { transform: "translateX(0)", opacity: 1 },
    ], { duration: changedTrack ? 230 : 180, easing: "cubic-bezier(.2,.75,.28,1)" });
    const outgoing = outgoingRef.current?.animate([
      { transform: `translateX(${offset}px)`, opacity: 1 },
      { transform: `translateX(${sign * 72}px)`, opacity: 0 },
    ], { duration: 160, easing: "cubic-bezier(.22,.61,.36,1)", fill: "forwards" });
    incoming.onfinish = () => onSlideEnd(slide);
    return () => {
      incoming.onfinish = null;
      incoming.cancel();
      outgoing?.cancel();
    };
  }, [changedTrack, onSlideEnd, slide]);

  return (
    <div className="pl-now">
      <div
        ref={currentRef}
        className="pl-now-content pl-now-current"
        data-sliding={dragging || slide ? "" : undefined}
        style={dragging ? ({ "--pl-swipe-transform": `translateX(${dragOffset(dragging)}px)` } as CSSProperties) : undefined}
      >
        <TrackDetails track={track} error={error} reconnecting={reconnecting} controls={controls} />
      </div>
      {/* 退場する曲情報は表示専用にして、操作や読み上げが重複しないようにする。 */}
      {changedTrack && (
        <div ref={outgoingRef} className="pl-now-content pl-now-outgoing" aria-hidden="true">
          <TrackDetails track={slide.previous} error={slide.previousError} />
        </div>
      )}
    </div>
  );
}
