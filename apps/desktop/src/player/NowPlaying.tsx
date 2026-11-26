// 再生画面（プレーヤーのジャケットを押すと開く）。
// 今の曲を大きなジャケットで見せる。操作は画面下部のプレーヤーをそのまま使う（同じボタンを二重に置かない）。
import { useEffect } from "react";
import type { CSSProperties } from "react";
import "./NowPlaying.css";
import { usePlayer } from "./PlayerContext";
import { formatTime } from "../screens/playback";
import { BackIcon, NoteIcon } from "../icons";

const NEXT_ROWS = 5; // 「次に再生」に出す曲の数

type Props = {
  onClose: () => void;
  onArtist: (name: string) => void; // アーティスト名を押したとき（再生画面を閉じて、その画面へ）
  onAlbum: () => void; // アルバム名を押したとき
};

export function NowPlaying({ onClose, onArtist, onAlbum }: Props) {
  const p = usePlayer();
  const upcoming = p.upcoming().slice(0, NEXT_ROWS);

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
    <section className="now-playing" aria-label="再生画面">
      {/* 背景：ジャケットをぼかして敷く（無ければブランドのグラデ） */}
      <div
        className={art ? "now-bg" : "now-bg plain"}
        style={art ? ({ "--now-art": `url("${art}")` } as CSSProperties) : undefined}
        aria-hidden="true"
      />

      <button type="button" className="now-close" onClick={onClose} aria-label="再生画面を閉じる" title="閉じる（Esc）">
        <BackIcon />
      </button>

      <div className="now-main">
        <div className="now-art">{art ? <img src={art} alt="" /> : <NoteIcon />}</div>
        <div className="now-info">
          <div className="now-kind">{p.isPlaying ? "再生中" : "一時停止中"}</div>
          <h2 className="now-title">{p.current.title}</h2>
          {/* 曲の表・プレーヤーと同じく、名前を押すとその画面へ（P7） */}
          <button type="button" className="now-artist now-link" onClick={() => p.current && onArtist(p.current.artist)}>
            {p.current.artist}
          </button>
          <button type="button" className="now-album now-link" onClick={onAlbum}>
            {p.current.album}
          </button>

          {upcoming.length > 0 && (
            <div className="now-next">
              <div className="now-next-label">次に再生</div>
              <ol>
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
