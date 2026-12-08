// ホームの一番上の「ライク」のカード（前の「マイブーム」）。文字だけの案内ではなく、プレイリストの顔として見せる。
//   左：入っている曲のジャケットを 4 枚まで並べた絵（押すとリストを開く）
//   右上：名前・曲数と時間・再生の操作
//   右下：最近入れた曲を 4 曲まで（押すと、その曲からリストを流す）
// 曲が無いときは、絵の代わりにリストの印を出し、曲の一覧へ行くボタンだけを置く（説明の文は書かない）。
import "./MyBoomCard.css";
import { HeartIcon, NoteIcon, PlayIcon, ShuffleIcon } from "../icons";
import type { Track } from "./libraryData";
import { t, t as tr } from "../i18n";
import { coverAt, formatArtists } from "./libraryData";

type Props = {
  tracks: Track[]; // ライクの曲（リストの並び順）
  artOf: (id: string, hasCover: boolean) => string | null;
  totalText: string; // 合計時間（「48分」など）
  mixable: boolean; // 発見をまぜて再生できるか
  playable: (t: Track) => boolean;
  onPlay: () => void;
  onShuffle: () => void;
  onMix: () => void;
  onPlayFrom: (index: number) => void; // リストの index 番目の曲から流す
  onOpen: () => void; // リストを開く
  onBrowse: () => void; // 曲の一覧へ（空のとき）
};

export function MyBoomCard({ tracks, artOf, totalText, mixable, playable, onPlay, onShuffle, onMix, onPlayFrom, onOpen, onBrowse }: Props) {
  const empty = tracks.length === 0;
  const canPlay = tracks.some(playable);
  // 最近入れた曲（リストの後ろのほうが新しい）
  const recent = tracks.map((t, index) => ({ t, index })).slice(-4).reverse();

  return (
    <section className="myboom" aria-label={t("personal.current")}>
      {/* リストの顔は、いつもハート（いろいろなアルバムの曲が入るので、どれか 1 曲のジャケットにはしない） */}
      <button type="button" className="myboom-art" onClick={onOpen} aria-label={t("lib.open", { name: t("personal.current") })} title={t("lib.open", { name: t("personal.current") })}>
        <span className="mark-art mark-like"><HeartIcon filled /></span>
      </button>

      <div className="myboom-main">
        <div className="myboom-kind">{t("nav.playlists")}</div>
        <h2 className="myboom-title">{t("personal.current")}</h2>
        <div className="myboom-meta">{empty ? t("lib.noSongsYet") : `${t("common.songCount", { count: tracks.length })}・${totalText}`}</div>
        <div className="myboom-actions">
          {empty ? (
            <button type="button" className="btn" onClick={onBrowse}>{t("mb.browse")}</button>
          ) : (
            <>
              <button type="button" className="btn primary" disabled={!canPlay} onClick={onPlay}><PlayIcon />{t("player.play")}</button>
              <button type="button" className="btn" disabled={!canPlay || tracks.length < 2} onClick={onShuffle}><ShuffleIcon />{t("player.shuffle")}</button>
              {mixable && <button type="button" className="btn" onClick={onMix}>{t("lib.playMixed")}</button>}
            </>
          )}
        </div>
      </div>

      {recent.length > 0 && (
        <ol className="myboom-recent" aria-label={t("mb.recent")}>
          {recent.map(({ t, index }) => {
            const art = artOf(t.id, t.hasCover);
            return (
              <li key={t.id}>
                <button type="button" className="myboom-song" disabled={!playable(t)} onClick={() => onPlayFrom(index)} title={tr("mb.playFrom", { title: t.title, artist: t.artist })}>
                  <span className="myboom-song-art">
                    {art ? <img src={coverAt(art, 160)} alt="" loading="lazy" /> : <NoteIcon />}
                    <PlayIcon className="art-play" />
                  </span>
                  <span className="myboom-song-text">
                    <span className="myboom-song-title">{t.title}</span>
                    <span className="myboom-song-sub">{formatArtists(t.artist)}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
