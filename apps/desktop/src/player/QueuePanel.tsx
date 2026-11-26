// 再生キュー（プレーヤーの「キュー」ボタンで開く。右側のパネル）。
// 上に「再生中」、下に「次に再生」の曲を流れる順に並べる（時間の流れを上から下へ）。押すとその曲へ飛ぶ。
// 行ごとの「×」で外し、「次に再生」の見出しの横の「消去」で、これから流れる曲を全部外す
// （消去を見出しの横に置き、何が消えるかを近さで示す。再生中の曲と、前の曲で戻れる曲は消さない）。
// 広い画面では本文と並べて置き（曲を探しながら見られる）、狭い画面では本文に重ねる。根拠は docs/desktop-ux.md 6 章。
import { useEffect, useRef } from "react";
import { usePlayer } from "./PlayerContext";
import { formatTime } from "../screens/playback";
import { formatTotal } from "../screens/format";
import { CloseIcon, EqIcon, NoteIcon } from "../icons";

const MAX_ROWS = 100; // 一度に並べる数（キューが長くても重くならないように）

type Props = {
  docked: boolean; // 本文と並べて置くか（偽なら本文に重ねる）
  onClose: () => void;
};

export function QueuePanel({ docked, onClose }: Props) {
  const p = usePlayer();
  const ref = useRef<HTMLElement>(null);
  const upcoming = p.upcoming();
  const upcomingSec = upcoming.reduce((sum, u) => sum + u.item.durationSec, 0);

  // 重ねて出しているときだけ、外側のクリック・Esc で閉じる（並べているときは、開いたまま曲を探せるように）
  useEffect(() => {
    if (docked) return;
    const onDown = (e: MouseEvent) => {
      const el = e.target as HTMLElement;
      if (!ref.current?.contains(el) && !el.closest(".pl-queue-btn")) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault(); // この Esc は使った（ほかの「Esc で閉じる・外す」に重ねて効かせない）
      onClose();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [docked, onClose]);

  return (
    <aside ref={ref} className={docked ? "queue docked" : "queue floating"} aria-label="再生キュー">
      <div className="queue-head">
        <h2>再生キュー</h2>
        {p.shuffle && <span className="queue-tag">シャッフル</span>}
        {p.repeat !== "off" && <span className="queue-tag">{p.repeat === "one" ? "1 曲リピート" : "リピート"}</span>}
        <button type="button" className="icon-btn small" onClick={onClose} aria-label="再生キューを閉じる" title="閉じる">
          <CloseIcon />
        </button>
      </div>

      <div className="queue-body">
        <div className="queue-label">再生中</div>
        {p.current ? (
          <div className="queue-row is-current">
            <span className="queue-art" aria-hidden="true">
              {p.current.art ? <img src={p.current.art} alt="" /> : <NoteIcon />}
            </span>
            <span className="queue-meta">
              <span className="queue-title">{p.current.title}</span>
              <span className="queue-sub">{p.current.artist}</span>
            </span>
            <EqIcon playing={p.isPlaying} className="queue-eq" />
          </div>
        ) : (
          <p className="queue-empty">再生していません。曲の行を押すと、その一覧の順に流れます。</p>
        )}

        <div className="queue-label">
          <span>次に再生</span>
          {upcoming.length > 0 && (
            <span className="queue-count">
              {upcoming.length} 曲 ・ {formatTotal(upcomingSec)}
            </span>
          )}
          {upcoming.length > 0 && (
            <button type="button" className="link queue-clear" onClick={p.clearUpcoming} title="これから流れる曲を全部外す（今の曲は流したまま）">
              消去
            </button>
          )}
        </div>
        {upcoming.length === 0 ? (
          <p className="queue-empty">
            {p.repeat === "all" && p.current
              ? "最後まで流れたら、最初に戻ります。"
              : "このあとに流れる曲はありません。曲の「…」の「次に再生」で足せます。"}
          </p>
        ) : (
          <ol className="queue-list">
            {upcoming.slice(0, MAX_ROWS).map(({ item, pos }) => (
              <li key={`${pos}-${item.id}`} className="queue-li">
                <button type="button" className="queue-row" onClick={() => p.playAt(pos)} title="この曲へ飛ぶ">
                  <span className="queue-art" aria-hidden="true">
                    {item.art ? <img src={item.art} alt="" loading="lazy" /> : <NoteIcon />}
                  </span>
                  <span className="queue-meta">
                    <span className="queue-title">{item.title}</span>
                    <span className="queue-sub">{item.artist}</span>
                  </span>
                  <span className="queue-time">{formatTime(item.durationSec)}</span>
                </button>
                <button
                  type="button"
                  className="queue-remove"
                  onClick={() => p.removeUpcoming(pos)}
                  aria-label={`「${item.title}」をキューから外す`}
                  title="キューから外す"
                >
                  <CloseIcon />
                </button>
              </li>
            ))}
          </ol>
        )}
        {upcoming.length > MAX_ROWS && <p className="queue-more">ほか {upcoming.length - MAX_ROWS} 曲</p>}
      </div>
    </aside>
  );
}
