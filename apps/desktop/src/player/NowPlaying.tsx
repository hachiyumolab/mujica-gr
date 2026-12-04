// 再生画面（プレーヤーのジャケットを押すと開く）。
// 今の曲を大きなジャケットで見せる。操作は画面下部のプレーヤーをそのまま使う（同じボタンを二重に置かない）。
import { useEffect, useState } from "react";
import type { CSSProperties } from "react";
import "./NowPlaying.css";
import { usePlayer } from "./PlayerContext";
import { formatTime } from "../screens/playback";
import { BackIcon, NoteIcon } from "../icons";
import { DopagakiSpectrum } from "../DopagakiSpectrum";
import { DopagakiQuick } from "../DopagakiQuick";

// 「次に再生」は、キューの残り全部をスクロールして見られる。全曲を再生しているときは数千曲になるので、
// はじめはこの数だけ描き、下の端に近づいたら同じ数ずつ足す
const NEXT_PAGE = 50;
const NEXT_MORE_PX = 240; // 下の端からこの距離まで来たら、続きを描く

type Props = {
  onClose: () => void;
};

export function NowPlaying({ onClose }: Props) {
  const p = usePlayer();
  const [nextLimit, setNextLimit] = useState(NEXT_PAGE);
  const allUpcoming = p.upcoming();
  const upcoming = allUpcoming.slice(0, nextLimit);

  // Esc で閉じる
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault(); // この Esc は使った（ほかの「Esc で閉じる・外す」に重ねて効かせない）
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // 曲がなくなったら（ライブラリから外したなど）閉じる
  useEffect(() => {
    if (!p.current) onClose();
  }, [p.current, onClose]);

  if (!p.current) return null;
  const art = p.current.art;

  return (
    <section className="now" aria-label="再生画面">
      {/* 背景：ジャケットをぼかして敷く（無ければブランドのグラデ） */}
      {art && (
        <div className="now-bg" style={{ "--now-art": `url("${art}")` } as CSSProperties} aria-hidden="true" />
      )}

      <button type="button" className="now-close" onClick={onClose} aria-label="再生画面を閉じる" title="閉じる（Esc）">
        <BackIcon />
      </button>
      {/* ドパガキモードの再生画面は上のバーを隠すので、ここにも同じボタンを置く（右上。ドパガキモードのときだけ出る） */}
      <div className="now-dopa">
        <DopagakiQuick className="now-close" />
      </div>

      <div className="now-main">
        <div className="now-art-stage">
          <DopagakiSpectrum />
          <div className="now-art">{art ? <img src={art} alt="" /> : <NoteIcon />}</div>
        </div>
        <div className="now-info">
          <div className="now-kind">{p.isPlaying ? "再生中" : "一時停止中"}</div>
          <h2 className="now-title">{p.current.title}</h2>
          <div className="now-artist">{p.current.artist}</div>
          <div className="now-album">{p.current.album}</div>

          {upcoming.length > 0 && (
            <div className="now-next">
              <div className="now-next-label">次に再生</div>
              {/* この一覧だけがスクロールする（「次に再生」の見出しは動かない） */}
              <ol
                onScroll={(e) => {
                  const el = e.currentTarget;
                  if (nextLimit < allUpcoming.length && el.scrollHeight - el.scrollTop - el.clientHeight < NEXT_MORE_PX) {
                    setNextLimit((n) => n + NEXT_PAGE);
                  }
                }}
              >
                {upcoming.map(({ item, pos }) => (
                  <li key={pos}>
                    <button type="button" onClick={() => p.playAt(pos)} title="この曲へ飛ぶ">
                      <span className="now-next-title">{item.title}</span>
                      <span className="now-next-artist">{item.artist}</span>
                      <span className="now-next-time">{formatTime(item.durationSec)}</span>
                    </button>
                  </li>
                ))}
              </ol>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
