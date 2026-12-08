// ホーム画面。開いてすぐ聴き始められる入口。
//   ・続きから（最後に聴いていた曲を、そのアルバムの続きと一緒に流す）
//   ・きょうの 1 枚（日替わりのアルバム。忘れていた曲との出会い）
//   ・最近追加したアルバム／最近聴いたアルバム
// 聴いた記録は端末の中だけに残す（サーバーには送らない）。表示の計算は homeData.ts にある。
import { useMemo } from "react";
import "./Home.css";
import { AlbumStack, albumStackOf } from "./AlbumStack";
import { NoteIcon, PlayIcon } from "../icons";
import { startTrackDrag } from "../library/LibraryContext";
import { MarqueeLabel } from "../MarqueeLabel";
import type { Album, Track } from "./libraryData";
import { albumKeyOf, albumOfTheDay, newestAlbums, recentAlbums, todayKey } from "./homeData";
import { TOUCH } from "./useLongPress";
import { t } from "../i18n";
import { OverlayScrollbar } from "../OverlayScrollbar";
import { formatArtists } from "./libraryData";

const ROW_MAX = 14; // 1 つの帯に並べるアルバムの数

type Props = {
  albums: Album[]; // 全アルバム
  tracks: Track[]; // 全曲
  recentIds: string[]; // 最近聴いた曲（新しい順）
  artOf: (id: string, hasCover: boolean) => string | null; // ジャケットの URL
  coverSeed: number; // 重ねる絵の選び方（画面を開くたびに変わる。アルバムの一覧と同じ）
  onOpenAlbum: (key: string) => void;
  onPlayAlbum: (key: string) => void;
  onPlayTrack: (list: Track[], index: number) => void; // 曲の並びと、その何番目から流すか
};

export function Home({ albums, tracks, recentIds, artOf, coverSeed, onOpenAlbum, onPlayAlbum, onPlayTrack }: Props) {
  // 続きから：最近聴いた曲のうち、いまもライブラリにある最新の曲（そのアルバムの順で、続けて流す）
  const resume = useMemo(() => {
    const byId = new Map(tracks.map((t) => [t.id, t]));
    for (const id of recentIds) {
      const track = byId.get(id);
      if (!track) continue;
      const list = tracks.filter((t) => albumKeyOf(t) === albumKeyOf(track));
      return { track, list, index: list.findIndex((t) => t.id === id) };
    }
    return null;
  }, [tracks, recentIds]);

  const today = useMemo(() => albumOfTheDay(albums, todayKey()), [albums]);
  const newest = useMemo(() => newestAlbums(albums, tracks, ROW_MAX), [albums, tracks]);
  // 「続きから」のカードに出ているアルバム。同じアルバムを、きょうの 1 枚と、最近聴いた帯に、重ねて出さないために使う
  const resumeKey = resume ? albumKeyOf(resume.track) : null;
  // きょうの 1 枚を再生すると、「続きから」も同じアルバムになる。そのときは、カードを 1 枚にまとめる
  // （きょうの 1 枚が、途中で別のアルバムに変わると、かえって混乱するので、変えない）
  const sameAsToday = !!today && resumeKey === today.key;
  const recent = useMemo(
    () => recentAlbums(albums, tracks, recentIds, ROW_MAX + 1).filter((a) => a.key !== resumeKey).slice(0, ROW_MAX),
    [albums, tracks, recentIds, resumeKey],
  );

  // ジャケット（何種類もあれば重ねる。無ければ ♪ の枠）
  const cover = (album: Album) => {
    const stack = albumStackOf(album, coverSeed, artOf);
    if (stack.length > 1) return { stacked: true, node: <AlbumStack album={album} stack={stack} seed={coverSeed} /> };
    const url = album.coverTrackId ? artOf(album.coverTrackId, true) : null;
    return { stacked: false, node: url ? <img src={url} alt="" loading="lazy" /> : <NoteIcon /> };
  };
  const todayCover = today ? cover(today) : null;

  return (
    <div className="home">
      {/* 大きなカード：続きから／きょうの 1 枚 */}
      <section className="home-hero">
        {resume && (
          <article className="home-card">
            <div className="home-card-art" aria-hidden="true">
              {/* ジャケットが取れないとき（オフラインなど）は、壊れた画像ではなく ♪ の枠にする */}
              {resume.track.hasCover && artOf(resume.track.id, true) ? <img src={artOf(resume.track.id, true) ?? ""} alt="" /> : <NoteIcon />}
            </div>
            <div className="home-card-body">
              <div className="home-card-kind">{t(sameAsToday ? "home.todayResume" : "home.resume")}</div>
              <div className="home-card-title">{resume.track.title}</div>
              <div className="home-card-sub">
                {formatArtists(resume.track.artist)} ・ {resume.track.album}
              </div>
              <div className="home-card-actions">
                <button type="button" className="btn primary" onClick={() => onPlayTrack(resume.list, Math.max(0, resume.index))}>
                  <PlayIcon />
                  {t("player.play")}
                </button>
                {sameAsToday && (
                  <button type="button" className="btn" onClick={() => onOpenAlbum(resumeKey as string)}>
                    {t("home.openAlbum")}
                  </button>
                )}
              </div>
            </div>
          </article>
        )}
        {today && !sameAsToday && (
          <article className="home-card">
            <button
              type="button"
              className={todayCover?.stacked ? "home-card-art stack" : "home-card-art"}
              draggable={!TOUCH}
              onDragStart={(e) => startTrackDrag(e, tracks.filter((t) => albumKeyOf(t) === today.key).map((t) => t.id), today.title)}
              onClick={() => onOpenAlbum(today.key)}
              aria-label={t("lib.open", { name: today.title })}
            >
              {todayCover?.node}
            </button>
            <div className="home-card-body">
              <div className="home-card-kind">{t("home.today")}</div>
              <div className="home-card-title">{today.title}</div>
              <div className="home-card-sub">
                {formatArtists(today.artist)} ・ {t("common.songCount", { count: today.trackIds.length })}
              </div>
              <div className="home-card-actions">
                <button type="button" className="btn primary" onClick={() => onPlayAlbum(today.key)}>
                  <PlayIcon />
                  {t("player.play")}
                </button>
                <button type="button" className="btn" onClick={() => onOpenAlbum(today.key)}>
                  {t("home.openAlbum")}
                </button>
              </div>
            </div>
          </article>
        )}
      </section>

      <AlbumRow title={t("home.newest")} albums={newest} tracks={tracks} cover={cover} onOpen={onOpenAlbum} onPlay={onPlayAlbum} />
      <AlbumRow title={t("home.recent")} albums={recent} tracks={tracks} cover={cover} onOpen={onOpenAlbum} onPlay={onPlayAlbum} />
    </div>
  );
}

// アルバムのタイルを横に並べた帯（はみ出す分は横にスクロール）。タイルはアルバムの一覧と同じ見た目・同じ操作
function AlbumRow({
  title,
  albums,
  tracks,
  cover,
  onOpen,
  onPlay,
}: {
  title: string;
  albums: Album[];
  tracks: Track[]; // 全曲（タイルをドラッグしたときに、そのアルバムの曲を集める）
  cover: (album: Album) => { stacked: boolean; node: React.ReactNode };
  onOpen: (key: string) => void;
  onPlay: (key: string) => void;
}) {
  if (albums.length === 0) return null;
  return (
    <section className="home-section">
      <h2 className="home-h">{title}</h2>
      <div className="home-row">
        {albums.map((a) => {
          const art = cover(a);
          return (
            <div key={a.key} className="lib-album">
              <div
                className="lib-album-art"
                draggable={!TOUCH}
                onDragStart={(e) => startTrackDrag(e, tracks.filter((t) => albumKeyOf(t) === a.key).map((t) => t.id), a.title)}
              >
                <button type="button" className={art.stacked ? "lib-album-cover stack" : "lib-album-cover"}
                  aria-label={art.stacked ? t("lib.openStack", { name: a.title, kinds: a.coverTrackIds.length }) : t("lib.open", { name: a.title })}
                  onClick={() => onOpen(a.key)}>
                  {art.node}
                </button>
                <button type="button" className="lib-album-play" aria-label={t("lib.playNamed", { name: a.title })} title={t("player.play")} onClick={() => onPlay(a.key)}>
                  <PlayIcon />
                </button>
              </div>
              <button type="button" className="lib-album-text" tabIndex={-1} title={`${a.title} — ${formatArtists(a.artist)}`} onClick={() => onOpen(a.key)}>
                <MarqueeLabel text={a.title} className="lib-album-title" />
                <MarqueeLabel text={`${formatArtists(a.artist)} ・ ${t("common.songCount", { count: a.trackIds.length })}`} className="lib-album-sub" />
              </button>
            </div>
          );
        })}
        <OverlayScrollbar axis="x" />
      </div>
    </section>
  );
}
