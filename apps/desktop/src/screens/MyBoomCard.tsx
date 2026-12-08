// ホームの一番上の「お気に入り」のカード（前の「マイブーム」）。文字だけの案内ではなく、プレイリストの顔として見せる。
//   左：入っている曲のジャケットを重ねた絵（何種類もあるアルバムと同じ見せ方。押すとリストを開く）
//   右上：名前・曲数と時間・再生の操作
//   右下：最近入れた曲を 4 曲まで（押すと、その曲からリストを流す）
// 曲が無いときは、絵の代わりにリストの印を出し、曲の一覧へ行くボタンだけを置く（説明の文は書かない）。
import "./MyBoomCard.css";
import type { CSSProperties } from "react";
import { stackLayout } from "./coverStack";
import { HeartIcon, NoteIcon, PlayIcon, ShuffleIcon } from "../icons";
import type { Track } from "./libraryData";
import { t, t as tr } from "../i18n";
import { coverAt, formatArtists, pickCovers } from "./libraryData";

type Props = {
  tracks: Track[]; // お気に入りの曲（リストの並び順）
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
  seed: number; // 重ねる絵の選び方の種（ホームを開き直すと変わる）
};

export function MyBoomCard({ tracks, artOf, totalText, mixable, playable, onPlay, onShuffle, onMix, onPlayFrom, onOpen, onBrowse, seed }: Props) {
  const empty = tracks.length === 0;
  const canPlay = tracks.some(playable);
  // 最近入れた曲（リストの後ろのほうが新しい）
  const recent = tracks.map((t, index) => ({ t, index })).slice(-4).reverse();

  // 同じ絵は 1 枚にまとめる。画像の場所を取れない曲（つながる前・オフライン）は使わない
  const kinds = new Map<string, string>(); // 絵の見分け → 曲の id
  for (const song of tracks) if (song.hasCover && !kinds.has(song.coverHash ?? song.id)) kinds.set(song.coverHash ?? song.id, song.id);
  const stack = pickCovers([...kinds.values()], seed, "like").map((id) => artOf(id, true)).filter((url): url is string => url !== null);
  const layout = stack.length > 1 ? stackLayout(stack.length, seed, "like") : [];

  return (
    <section className="myboom" aria-label={t("personal.current")}>
      {/* リストの顔は、中の曲のジャケット。何種類もあれば重ね、絵が 1 枚も無いときだけハートにする */}
      <button type="button" className={stack.length > 1 ? "myboom-art stack" : "myboom-art"} onClick={onOpen} aria-label={t("lib.open", { name: t("personal.current") })} title={t("lib.open", { name: t("personal.current") })}>
        {stack.length > 1 ? (
          stack.map((src, depth) => ({ src, depth, card: layout[depth] })).reverse().map(({ src, depth, card }) => (
            <span key={src} className={depth === 0 ? "lib-stack-card front" : "lib-stack-card"}
              style={{
                "--depth": depth,
                "--left": `${card.left * 100}%`, "--bottom": `${card.bottom * 100}%`, "--size": `${card.size * 100}%`,
                "--tilt": `${card.tilt}deg`,
              } as CSSProperties}>
              <img src={coverAt(src, 480)} alt="" draggable={false} />
            </span>
          ))
        ) : stack.length === 1 ? (
          <img src={coverAt(stack[0], 480)} alt="" draggable={false} />
        ) : (
          <span className="mark-art mark-like"><HeartIcon filled /></span>
        )}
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
