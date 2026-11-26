// ジャケットのカードの並び（アルバム・アーティスト）。
// アルバムは四角、アーティストは丸（人とアルバムを形で見分ける。Spotify・Apple Music と同じ）。
// カードは最小 168px：ジャケットで見分けられる大きさ（150px 以上）を保ち、1,000px の本文で 5 列ほど並ぶ。
import type { Album } from "../libraryData";
import type { Artist } from "../browse";
import { albumTrackOrder } from "../browse";
import { NoteIcon, PlayIcon } from "../../icons";
import { useNav } from "../../shell/NavContext";
import { useLibrary } from "./LibraryContext";
import { initialOf } from "./PageHeader";

type AlbumGridProps = {
  albums: Album[];
  showArtist?: boolean; // アーティストの画面では、同じ名前を全部に出さない（代わりに年を出す）
  label: string; // 並びの名前（読み上げ用）
};

export function AlbumGrid({ albums, showArtist = true, label }: AlbumGridProps) {
  const lib = useLibrary();
  const nav = useNav();
  return (
    <ul className="cards" aria-label={label}>
      {albums.map((album) => {
        const art = lib.albumArt(album);
        const unsent = lib.unsentIds.size > 0 ? album.trackIds.filter((id) => lib.unsentIds.has(id)).length : 0;
        return (
          <li key={album.key} className="card-item">
            {/* ジャケット（押すとアルバムを開く）と、その上に重ねる再生ボタン（開かずに、そのまま流せる） */}
            <div className="card-art">
              <button type="button" className="card-cover" aria-label={`アルバム「${album.title}」を開く`} onClick={() => nav.navigate({ kind: "album", key: album.key })}>
                {art ? <img src={art} alt="" loading="lazy" /> : <NoteIcon />}
              </button>
              <button
                type="button"
                className="card-play"
                aria-label={`「${album.title}」を再生`}
                title="再生"
                onClick={() => lib.play(albumTrackOrder(lib.tracksOfAlbum(album)))}
              >
                <PlayIcon />
              </button>
            </div>
            <button type="button" className="card-title" tabIndex={-1} onClick={() => nav.navigate({ kind: "album", key: album.key })}>
              {album.title}
            </button>
            <div className="card-sub">
              {showArtist ? (
                <button type="button" className="cell-link" tabIndex={-1} onClick={() => nav.openArtist(album.artist)}>
                  {album.artist}
                </button>
              ) : (
                <span>{album.year ?? "年不明"}</span>
              )}
              {unsent > 0 && <span className="tag-unsent"> 未アップロード {unsent} 曲</span>}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

type ArtistGridProps = {
  artists: Artist[];
  label: string;
};

export function ArtistGrid({ artists, label }: ArtistGridProps) {
  const lib = useLibrary();
  const nav = useNav();
  return (
    <ul className="cards" aria-label={label}>
      {artists.map((artist) => {
        const art = artist.coverTrackId ? lib.artOf(artist.coverTrackId, true) : null;
        return (
          <li key={artist.name} className="card-item artist">
            <div className="card-art">
              <button type="button" className="card-cover round" aria-label={`アーティスト「${artist.name}」を開く`} onClick={() => nav.openArtist(artist.name)}>
                {art ? <img src={art} alt="" loading="lazy" /> : <span className="card-letter">{initialOf(artist.name)}</span>}
              </button>
            </div>
            <button type="button" className="card-title" tabIndex={-1} onClick={() => nav.openArtist(artist.name)}>
              {artist.name}
            </button>
            <div className="card-sub">
              アルバム {artist.albumKeys.length} 枚 ・ {artist.trackCount} 曲
            </div>
          </li>
        );
      })}
    </ul>
  );
}
