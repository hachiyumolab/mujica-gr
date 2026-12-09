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
  inline?: boolean; // 文章の中のリンクにする（行の終わりを「…」1 つでまとめるため。自動で流す表示はしない）
  onOpen?: () => void;
};

export function TrackMetadataLink({ kind, text, className = "", auto, inline, onOpen }: Props) {
  const linkLabel = t(kind === "artist" ? "player.openArtist" : "player.openAlbum", { name: text });
  if (inline) {
    // ボタンは 1 つの箱になって文字の途中で省略できないので、リンクにする
    if (!onOpen) return <span>{text}</span>;
    return (
      <a href="#" draggable={false} className="track-metadata-link" aria-label={linkLabel}
        onClick={(event) => { event.preventDefault(); onOpen(); }}>
        {text}
      </a>
    );
  }
  const label = <MarqueeLabel text={text} className="track-metadata-label" auto={auto} />;
  const valueClass = `track-metadata-value ${className}`;
  if (!onOpen) return <span className={valueClass}>{label}</span>;
  return (
    <button type="button" className={`${valueClass} track-metadata-link`} onClick={onOpen}
      aria-label={linkLabel}>
      {label}
    </button>
  );
}

export function TrackArtistLinks({ text, className = "", oneLine, onOpen }: {
  text: string;
  className?: string;
  oneLine?: boolean; // 1 行の欄。何人もいて入りきらないときは、後ろをまとめて「…」にする
  onOpen?: (artist: string) => void;
}) {
  const credits = artistCredits(text);
  // 名前が 1 つだけなら、今までどおり（乗せると横に流して全部読める）
  const inline = oneLine && (credits.length > 1 || !!credits[0]?.actor);
  return (
    <span className={`track-artist-links track-metadata-value ${inline ? "one-line" : ""} ${className}`}
      title={inline ? text : undefined}>
      {/* 名前の間は、ほかの一覧と同じ「、」で区切る。
          キャラソンは「キャラ（CV: 声優）」と出し、キャラ名でキャラのページ、声優名で声優のページを開く */}
      {credits.map((credit, i) => (
        <Fragment key={creditName(credit)}>
          {i > 0 && <span className="track-artist-sep" aria-hidden="true">、</span>}
          <TrackMetadataLink kind="artist" text={credit.name} inline={inline}
            onOpen={onOpen && (() => onOpen(creditName(credit)))} />
          {credit.actor && (
            <>
              <span className="track-artist-sep">{"（CV:\u00a0"}</span>
              <TrackMetadataLink kind="artist" text={credit.actor} inline={inline}
                onOpen={onOpen && (() => onOpen(credit.actor!))} />
              <span className="track-artist-sep">）</span>
            </>
          )}
        </Fragment>
      ))}
    </span>
  );
}
