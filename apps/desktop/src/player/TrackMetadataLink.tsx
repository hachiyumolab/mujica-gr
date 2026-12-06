import { artistNames } from "../screens/libraryData";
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
  const name = kind === "artist" ? "アーティスト" : "アルバム";
  return (
    <button type="button" className={`${valueClass} track-metadata-link`} onClick={onOpen}
      aria-label={`${name}「${text}」を開く`}>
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
      {artistNames(text).map((name) => (
        <TrackMetadataLink key={name} kind="artist" text={name} onOpen={onOpen && (() => onOpen(name))} />
      ))}
    </span>
  );
}
