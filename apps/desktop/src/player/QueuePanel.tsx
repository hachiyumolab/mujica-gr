// 再生キューの一覧（プレーヤーの「キュー」ボタンで開く）。
// 上に「再生中」、下に「次に再生」の曲を順番どおりに並べ、押すとその曲へ飛ぶ。
import { useEffect, useRef } from "react";
import { usePlayer } from "./PlayerContext";
import { t } from "../i18n";
import { formatTime } from "../screens/playback";
import { MIX_MODES, mixModeDescription, mixModeLabel } from "./playbackPreferences";
import { AutoMixIcon, EqIcon, NoteIcon } from "../icons";

const MAX_ROWS = 100; // 一度に並べる数（キューが長くても重くならないように）

type Props = {
  onClose: () => void;
};

export function QueuePanel({ onClose }: Props) {
  const p = usePlayer();
  const ref = useRef<HTMLElement>(null);
  const upcoming = p.upcoming();

  // 外側をクリック・Esc で閉じる（キューのボタンそのものは、ボタンの側で開閉する）
  useEffect(() => {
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
  }, [onClose]);

  return (
    <aside ref={ref} className="queue" aria-label="再生キュー" data-swipe-ignore="">
      <div className="queue-head">
        <h2>再生キュー</h2>
        {p.repeat !== "off" && <span className="queue-tag">{p.repeat === "one" ? "1 曲リピート" : "リピート"}</span>}
        {/* 曲のつなぎ方（オフ／AutoMix／Dpgk-Remix）：これから流れる曲の「つなぎ方」なので、キューの一覧に置く
            （これから流れる曲の話なので、キューの上に置く）。設定の「再生」と同じもので、どちらで変えても両方に反映される */}
        <div className="queue-mix" role="group" aria-label="曲のつなぎ方">
          {MIX_MODES.map((value) => (
            <button
              key={value}
              type="button"
              className={p.mixMode === value ? "queue-automix on" : "queue-automix"}
              data-dopa="automix"
              data-mix={value}
              aria-pressed={p.mixMode === value}
              title={`${mixModeLabel(value)}${t("common.colon")}${mixModeDescription(value)}`}
              onClick={() => p.setMixMode(value)}
            >
              {value !== "off" && <AutoMixIcon />}
              {mixModeLabel(value)}
            </button>
          ))}
        </div>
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
              {p.current.discoveryReason && <span className="queue-sub" title={p.current.discoveryReason}>{p.current.discoveryReason}</span>}
            </span>
            <EqIcon playing={p.isPlaying} className="queue-eq" />
          </div>
        ) : (
          <p className="queue-empty">再生していません</p>
        )}

        <div className="queue-label">
          次に再生{upcoming.length > 0 && <span className="queue-count">{upcoming.length} 曲</span>}
        </div>
        {upcoming.length === 0 ? (
          <p className="queue-empty">
            {p.repeat === "all" && p.current ? "最後まで流れたら、最初に戻ります。" : "このあとに流れる曲はありません。"}
          </p>
        ) : (
          <ol className="queue-list">
            {upcoming.slice(0, MAX_ROWS).map(({ item, pos }) => (
              <li key={pos}>
                <button type="button" className="queue-row" onClick={() => p.playAt(pos)} title="この曲へ飛ぶ">
                  <span className="queue-art" aria-hidden="true">
                    {item.art ? <img src={item.art} alt="" loading="lazy" /> : <NoteIcon />}
                  </span>
                  <span className="queue-meta">
                    <span className="queue-title">{item.title}</span>
                    <span className="queue-sub">{item.artist}</span>
                    {item.discoveryReason && <span className="queue-sub">{item.discoveryReason}</span>}
                  </span>
                  <span className="queue-time">{formatTime(item.durationSec)}</span>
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
