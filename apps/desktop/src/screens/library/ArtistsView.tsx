// アーティストの画面（一覧と、1 人のアーティスト）。
// 一覧：丸いカード。名前の順（日本語の読みに近い並び、数字は数として比べる。「（不明）」は最後）。
// 1 人：「アルバム」（新しい年から）→「曲」。少ないもの（アルバム）を先に、多いもの（曲）を後に置く。
//       曲の表で多いものを先に出すと、アルバムが数百曲の下に埋もれるため（検索結果と同じ考え）。
import { useMemo } from "react";
import { artistAlbums, artistTracks } from "../browse";
import { formatCount, formatTotal } from "../format";
import { useNav } from "../../shell/NavContext";
import { EmptyState } from "../../ui/EmptyState";
import { MicIcon } from "../../icons";
import { useIdleQueue, useLibrary } from "./LibraryContext";
import { LibraryFrame } from "./Frame";
import { AlbumGrid, ArtistGrid } from "./Cards";
import { PageHeader, PlayActions, initialOf } from "./PageHeader";
import { TrackTable } from "./TrackTable";

export function ArtistsView() {
  const lib = useLibrary();
  // 何も流れていないときの再生ボタン：全曲を、並んでいる順に流す
  useIdleQueue(lib.tracks);
  return (
    <section className="view">
      <LibraryFrame header={<PageHeader title="アーティスト" meta={`${formatCount(lib.artists.length)} 人`} />}>
        <ArtistGrid artists={lib.artists} label="アーティストの一覧" />
      </LibraryFrame>
    </section>
  );
}

export function ArtistView({ name }: { name: string }) {
  const lib = useLibrary();
  const nav = useNav();
  const albums = useMemo(() => artistAlbums(lib.albums, name), [lib.albums, name]);
  const tracks = useMemo(() => artistTracks(lib.tracks, lib.albums, name), [lib.tracks, lib.albums, name]);
  const totalSec = useMemo(() => tracks.reduce((sum, t) => sum + t.durationSec, 0), [tracks]);
  const cover = albums.find((a) => a.coverTrackId !== null);
  useIdleQueue(tracks);

  if (tracks.length === 0 && !lib.loading) {
    return (
      <section className="view">
        <LibraryFrame>
          <EmptyState
            icon={<MicIcon />}
            title="このアーティストの曲は見つかりません"
            body="曲をライブラリから外したか、タグが変わった可能性があります。"
            actions={
              <button type="button" className="btn primary" onClick={() => nav.navigate({ kind: "artists" })}>
                アーティストの一覧へ
              </button>
            }
          />
        </LibraryFrame>
      </section>
    );
  }

  return (
    <section className="view">
      <LibraryFrame
        header={
          <PageHeader
            kind="アーティスト"
            title={name}
            art={{ shape: "round", src: cover ? lib.albumArt(cover) : null, letter: initialOf(name) }}
            meta={`アルバム ${albums.length} 枚 ・ ${formatCount(tracks.length)} 曲 ・ ${formatTotal(totalSec)}`}
            actions={<PlayActions disabled={tracks.length === 0} onPlay={() => lib.play(tracks)} onShuffle={() => lib.shuffle(tracks)} />}
          />
        }
      >
        {albums.length > 0 && (
          <section className="view-section" aria-labelledby="artist-albums">
            <h2 id="artist-albums" className="section-title">
              アルバム
            </h2>
            <AlbumGrid albums={albums} showArtist={false} label={`${name} のアルバム`} />
          </section>
        )}
        <section className="view-section" aria-labelledby="artist-songs">
          <h2 id="artist-songs" className="section-title">
            曲
          </h2>
          <TrackTable
            tracks={tracks}
            label={`${name} の曲`}
            stateKey={`artist-${nav.entryId}`}
            showArt={lib.onServer && !lib.isDemo}
            showArtist={tracks.some((t) => t.artist !== name)}
            showGenre={false}
            currentArtist={name}
            reveal={nav.reveal}
          />
        </section>
      </LibraryFrame>
    </section>
  );
}
