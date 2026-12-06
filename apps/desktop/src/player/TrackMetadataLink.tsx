import { MarqueeLabel } from "../MarqueeLabel";

export type OpenTrackDetail = (kind: "artist" | "album", id: string) => void;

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
