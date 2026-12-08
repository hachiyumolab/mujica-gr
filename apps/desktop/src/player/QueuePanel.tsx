// 再生キューの一覧（プレーヤーの「キュー」ボタンで開く）。
// 上に「再生中」、下に「次に再生」の曲を順番どおりに並べ、押すとその曲へ飛ぶ。
import { useEffect, useRef } from "react";
import { usePlayer } from "./PlayerContext";
import { t } from "../i18n";
import { formatTime } from "../screens/playback";
import { MIX_MODES, mixModeDescription, mixModeLabel } from "./playbackPreferences";
import { AutoMixIcon, EqIcon, NoteIcon } from "../icons";
import { coverAt, formatArtists } from "../screens/libraryData";
import { OverlayScrollbar } from "../OverlayScrollbar";
import { QueueGrip } from "./QueueGrip";
import { useQueueReorder } from "./useQueueReorder";

const MAX_ROWS = 100; // 一度に並べる数（キューが長くても重くならないように）

type Props = {
  onClose: () => void;
};

export function QueuePanel({ onClose }: Props) {
  const p = usePlayer();
  const ref = useRef<HTMLElement>(null);
  const upcoming = p.upcoming();
  const reorder = useQueueReorder(p.move);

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
    <aside ref={ref} className="queue" aria-label={t("player.queue")} data-swipe-ignore="">
      <div className="queue-head">
        <h2>{t("player.queue")}</h2>
        {p.repeat !== "off" && <span className="queue-tag">{t(p.repeat === "one" ? "queue.repeatOne" : "queue.repeat")}</span>}
        {/* 曲のつなぎ方（オフ／AutoMix／Dpgk-Remix）：これから流れる曲の「つなぎ方」なので、キューの一覧に置く
            （これから流れる曲の話なので、キューの上に置く）。設定の「再生」と同じもので、どちらで変えても両方に反映される */}
        <div className="queue-mix" role="group" aria-label={t("mix.label")}>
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
        <div className="queue-label">{t("queue.nowPlaying")}</div>
        {p.current ? (
          <div className="queue-row is-current">
            <span className="queue-art" aria-hidden="true">
              {p.current.art ? <img src={coverAt(p.current.art, 160)} alt="" /> : <NoteIcon />}
            </span>
            <span className="queue-meta">
              <span className="queue-title">{p.current.title}</span>
              <span className="queue-sub">{formatArtists(p.current.artist)}</span>
              {p.current.discoveryReason && <span className="queue-sub" title={p.current.discoveryReason}>{p.current.discoveryReason}</span>}
            </span>
            <EqIcon playing={p.isPlaying} className="queue-eq" />
          </div>
        ) : (
          <p className="queue-empty">{t("player.idle")}</p>
        )}

        <div className="queue-label">
          {t("now.upNext")}{upcoming.length > 0 && <span className="queue-count">{t("common.songCount", { count: upcoming.length })}</span>}
          {upcoming.length > 0 && <button type="button" className="queue-clear" onClick={p.clearUpcoming}>{t("queue.clear")}</button>}
        </div>
        {upcoming.length === 0 ? (
          <p className="queue-empty">
            {t(p.repeat === "all" && p.current ? "queue.loop" : "queue.end")}
          </p>
        ) : (
          <ol className="queue-list">
            {upcoming.slice(0, MAX_ROWS).map(({ item, pos, id }) => (
              <li key={id} {...reorder.rowProps(id)}>
                <button type="button" className="queue-row" onClick={() => p.playAt(pos)} title={t("queue.jump")}>
                  <span className="queue-art" aria-hidden="true">
                    {item.art ? <img src={coverAt(item.art, 160)} alt="" loading="lazy" /> : <NoteIcon />}
                  </span>
                  <span className="queue-meta">
                    <span className="queue-title">{item.title}</span>
                    <span className="queue-sub">{formatArtists(item.artist)}</span>
                    {item.discoveryReason && <span className="queue-sub">{item.discoveryReason}</span>}
                  </span>
                  <span className="queue-time">{formatTime(item.durationSec)}</span>
                </button>
                <QueueGrip id={id} title={item.title} reorder={reorder} />
              </li>
            ))}
          </ol>
        )}
        {upcoming.length > MAX_ROWS && <p className="queue-more">{t("queue.more", { count: upcoming.length - MAX_ROWS })}</p>}
        <OverlayScrollbar />
      </div>
    </aside>
  );
}
