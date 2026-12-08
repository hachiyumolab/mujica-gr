import { Fragment } from "react";
import { artistCredits, creditName } from "../screens/libraryData";
import { t } from "../i18n";
import { MarqueeLabel } from "../MarqueeLabel";

export type OpenTrackDetail = (kind: "artist" | "album", id: string, artist?: string) => void;

type Props = {
  kind: "artist" | "album";
  text: string;
  className?: string;
  auto?: boolean;
  onOpen?: () => void;
};

export function TrackMetadataLink({ kind, text, className = "", auto, onOpen }: Props) {
  const label = <MarqueeLabel text={text} className="track-metadata-label" auto={auto} />;
  const valueClass = `track-metadata-value ${className}`;
  if (!onOpen) return <span className={valueClass}>{label}</span>;
  return (
    <button type="button" className={`${valueClass} track-metadata-link`} onClick={onOpen}
      aria-label={t(kind === "artist" ? "player.openArtist" : "player.openAlbum", { name: text })}>
      {label}
    </button>
  );
}

export function TrackArtistLinks({ text, className = "", onOpen }: {
  text: string;
  className?: string;
  onOpen?: (artist: string) => void;
}) {
  return (
    <span className={`track-artist-links track-metadata-value ${className}`}>
      {/* 名前の間は、ほかの一覧と同じ「、」で区切る。
          キャラソンは「キャラ（CV: 声優）」と出し、キャラ名でキャラのページ、声優名で声優のページを開く */}
      {artistCredits(text).map((credit, i) => (
        <Fragment key={creditName(credit)}>
          {i > 0 && <span className="track-artist-sep" aria-hidden="true">、</span>}
          <TrackMetadataLink kind="artist" text={credit.name} onOpen={onOpen && (() => onOpen(creditName(credit)))} />
          {credit.actor && (
            <>
              <span className="track-artist-sep">{"（CV:\u00a0"}</span>
              <TrackMetadataLink kind="artist" text={credit.actor} onOpen={onOpen && (() => onOpen(credit.actor!))} />
              <span className="track-artist-sep">）</span>
            </>
          )}
        </Fragment>
      ))}
    </span>
  );
}
