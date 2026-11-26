// アルバムの画面（一覧と、1 枚のアルバム）。
// 一覧：ジャケットのカード。既定はアーティスト順。右上の「並べ替え」で変えられる（見え方の設定なので、操作と離して右に置く）。
// 1 枚：曲はディスク → 曲番号の順（収録順が正しい順）。ディスクが 2 枚以上なら見出しを入れる。
//       アーティストの列は、アルバムのアーティストと違う曲があるときだけ出す（同じ名前を全行に出さない）。
import { useMemo, useState } from "react";
import { ALBUM_SORTS, albumTrackOrder, discSections, hasGuestArtists, parseAlbumSort, sortAlbums, type AlbumSort } from "../browse";
import { formatCount, formatTrackSummary } from "../format";
import { suggestFolder } from "../libraryData";
import { useNav } from "../../shell/NavContext";
import { EmptyState } from "../../ui/EmptyState";
import { AlbumIcon } from "../../icons";
import type { MenuEntry } from "../TrackMenu";
import { useIdleQueue, useLibrary } from "./LibraryContext";
import { LibraryFrame } from "./Frame";
import { AlbumGrid } from "./Cards";
import { PageHeader, PlayActions } from "./PageHeader";
import { TrackTable } from "./TrackTable";

const SORT_KEY = "mujica.albumSort"; // アルバムの並べ方を、端末に覚えておく

function loadAlbumSort(): AlbumSort {
  try {
    return parseAlbumSort(window.localStorage.getItem(SORT_KEY));
  } catch {
    return "artist";
  }
}

export function AlbumsView() {
  const lib = useLibrary();
  const [sort, setSort] = useState<AlbumSort>(loadAlbumSort);
  // 追加日は、サーバーの曲にだけある。端末のライブラリでは「追加した日」の並べ方を出さない
  const sorts = ALBUM_SORTS.filter((s) => s.key !== "recent" || lib.hasRecent);
  const current = sorts.some((s) => s.key === sort) ? sort : "artist";
  const albums = useMemo(() => sortAlbums(lib.albums, current), [lib.albums, current]);
  // 何も流れていないときの再生ボタン：並んでいるアルバムの順に、収録順で流す
  const idle = useMemo(() => albums.flatMap((a) => albumTrackOrder(lib.tracksOfAlbum(a))), [albums, lib.tracksOfAlbum]);
  useIdleQueue(idle);

  function changeSort(next: AlbumSort) {
    setSort(next);
    try {
      window.localStorage.setItem(SORT_KEY, next);
    } catch {
      // 保存できない環境では、この回だけの並べ方にする
    }
  }

  return (
    <section className="view">
      <LibraryFrame
        header={
          <PageHeader
            title="アルバム"
            meta={`${formatCount(albums.length)} 枚`}
            aside={
              <label className="sort-select">
                <span>並べ替え</span>
                <select value={current} onChange={(e) => changeSort(e.target.value as AlbumSort)}>
                  {sorts.map((s) => (
                    <option key={s.key} value={s.key}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </label>
            }
          />
        }
      >
        <AlbumGrid albums={albums} label="アルバムの一覧" />
      </LibraryFrame>
    </section>
  );
}

export function AlbumView({ albumKey }: { albumKey: string }) {
  const lib = useLibrary();
  const nav = useNav();
  const album = lib.albumByKey.get(albumKey) ?? null;
  const tracks = useMemo(() => (album ? albumTrackOrder(lib.tracksOfAlbum(album)) : []), [album, lib.tracksOfAlbum]);
  useIdleQueue(tracks);

  if (!album) {
    return (
      <section className="view">
        <LibraryFrame>
          <EmptyState
            icon={<AlbumIcon />}
            title="このアルバムは見つかりません"
            body="曲をライブラリから外したか、タグが変わった可能性があります。"
            actions={
              <button type="button" className="btn primary" onClick={() => nav.navigate({ kind: "albums" })}>
                アルバムの一覧へ
              </button>
            }
          />
        </LibraryFrame>
      </section>
    );
  }

  // 「…」の中身：サーバーの曲のアルバムだけ、端末の音声をこのアルバムに追加できる（送り先はアルバムの曲が多いフォルダ）
  const more: MenuEntry[] = [];
  if (lib.onServer && lib.baseUrl) {
    more.push({
      kind: "item",
      label: `このアルバムに音声を追加…（保存先：${suggestFolder(tracks.map((t) => t.sourcePath)) || "ルート"}）`,
      disabled: lib.busy,
      onSelect: () => void lib.uploadToAlbum(album),
    });
  }
  more.push({ kind: "item", label: "アーティストへ移動", onSelect: () => nav.openArtist(album.artist) });

  return (
    <section className="view">
      <LibraryFrame
        header={
          <PageHeader
            kind="アルバム"
            title={album.title}
            art={{ shape: "square", src: lib.albumArt(album) }}
            meta={
              <>
                <button type="button" className="meta-link" onClick={() => nav.openArtist(album.artist)}>
                  {album.artist}
                </button>
                {album.year !== null && ` ・ ${album.year}`}
                {` ・ ${formatTrackSummary(tracks.length, album.durationSec)}`}
              </>
            }
            actions={
              <PlayActions
                disabled={tracks.length === 0}
                onPlay={() => lib.play(tracks)}
                onShuffle={() => lib.shuffle(tracks)}
                more={more}
                moreLabel="アルバムのそのほかの操作"
              />
            }
          />
        }
      >
        <TrackTable
          tracks={tracks}
          label={`アルバム「${album.title}」の曲`}
          stateKey={`album-${nav.entryId}`}
          numbering="track"
          showAlbum={false}
          showArtist={hasGuestArtists(tracks)}
          showGenre={false}
          discHeadings={discSections(tracks).length > 0}
          currentAlbumKey={album.key}
          currentArtist={album.artist}
          reveal={nav.reveal}
        />
      </LibraryFrame>
    </section>
  );
}
