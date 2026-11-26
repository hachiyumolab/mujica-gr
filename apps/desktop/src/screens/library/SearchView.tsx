// 検索結果。ライブラリ全体から、アーティスト → アルバム → 曲 の順に出す。
// 件数の少ない区分（1 行に収まるカード）を先に、多い区分（曲の表）を最後に置く。
// 曲を先に出すと、数百曲の下にアーティストやアルバムが埋もれるため。並びは毎回同じ（P7）。根拠は docs/desktop-ux.md 4 章。
// 当たりの無い区分は出さない（空の見出しを並べない）。
import { useDeferredValue, useMemo } from "react";
import { makeTrackSearch, searchAlbums, searchArtists } from "../browse";
import { formatCount } from "../format";
import { useNav } from "../../shell/NavContext";
import { EmptyState } from "../../ui/EmptyState";
import { SearchIcon } from "../../icons";
import { useIdleQueue, useLibrary } from "./LibraryContext";
import { LibraryFrame } from "./Frame";
import { AlbumGrid, ArtistGrid } from "./Cards";
import { PageHeader, PlayActions } from "./PageHeader";
import { TrackTable } from "./TrackTable";

const MAX_ARTISTS = 6; // 1 行に収まる数だけ出す（もっと見たいときは語を足して絞る）
const MAX_ALBUMS = 8;

export function SearchView({ query }: { query: string }) {
  const lib = useLibrary();
  const nav = useNav();
  // 打っているあいだは、前の結果を出したまま次の結果を作る（1 文字ごとに打つ手が止まらないように）
  const q = useDeferredValue(query);
  const searchTracks = useMemo(() => makeTrackSearch(lib.tracks), [lib.tracks]);
  const tracks = useMemo(() => searchTracks(q), [searchTracks, q]);
  const albums = useMemo(() => searchAlbums(lib.albums, q), [lib.albums, q]);
  const artists = useMemo(() => searchArtists(lib.artists, q), [lib.artists, q]);
  useIdleQueue(tracks);
  const nothing = tracks.length === 0 && albums.length === 0 && artists.length === 0;

  return (
    <section className="view">
      <LibraryFrame
        header={
          <PageHeader
            kind="検索"
            title={`「${query.trim()}」`}
            meta={
              nothing
                ? "当てはまるものはありません"
                : [
                    artists.length > 0 && `アーティスト ${artists.length}`,
                    albums.length > 0 && `アルバム ${albums.length}`,
                    `曲 ${formatCount(tracks.length)}`,
                  ]
                    .filter(Boolean)
                    .join(" ・ ")
            }
            actions={
              tracks.length > 0 && (
                <PlayActions disabled={tracks.length === 0} onPlay={() => lib.play(tracks)} onShuffle={() => lib.shuffle(tracks)} />
              )
            }
          />
        }
      >
        {nothing ? (
          <EmptyState
            icon={<SearchIcon />}
            title="見つかりませんでした"
            body="曲名・アーティスト・アルバム・ジャンルから探します。語を減らすか、別の書き方（ひらがな・カタカナ・英字）で試してください。"
          />
        ) : (
          <>
            {artists.length > 0 && (
              <section className="view-section" aria-labelledby="search-artists">
                <h2 id="search-artists" className="section-title">
                  アーティスト
                  {artists.length > MAX_ARTISTS && <span className="section-count">上位 {MAX_ARTISTS} 件</span>}
                </h2>
                <ArtistGrid artists={artists.slice(0, MAX_ARTISTS)} label="検索で見つかったアーティスト" />
              </section>
            )}
            {albums.length > 0 && (
              <section className="view-section" aria-labelledby="search-albums">
                <h2 id="search-albums" className="section-title">
                  アルバム
                  {albums.length > MAX_ALBUMS && <span className="section-count">上位 {MAX_ALBUMS} 件</span>}
                </h2>
                <AlbumGrid albums={albums.slice(0, MAX_ALBUMS)} label="検索で見つかったアルバム" />
              </section>
            )}
            {tracks.length > 0 && (
              <section className="view-section" aria-labelledby="search-songs">
                <h2 id="search-songs" className="section-title">
                  曲<span className="section-count">{formatCount(tracks.length)} 曲</span>
                </h2>
                <TrackTable
                  tracks={tracks}
                  label="検索で見つかった曲"
                  stateKey={`search-${nav.entryId}`}
                  showArt={lib.onServer && !lib.isDemo}
                  showGenre={false}
                  reveal={nav.reveal}
                />
              </section>
            )}
          </>
        )}
      </LibraryFrame>
    </section>
  );
}
