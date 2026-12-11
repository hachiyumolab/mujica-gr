// 全画面の再生画面（スマホ幅）の操作：再生位置・シャッフル／前／再生／次／リピート・再生キュー・D.P.G.K. の強さ。
// スマホのミニプレーヤーは「再生」と「次の曲」だけなので、残りの操作はここに集める。
import { useCallback, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { t } from "../i18n";
import { DopagakiQuick } from "../DopagakiQuick";
import { NextIcon, PauseIcon, PlayIcon, PrevIcon, QueueIcon, RepeatIcon, ShuffleIcon } from "../icons";
import { formatTime } from "../screens/playback";
import { ModeFx } from "./ModeFx";
import { usePlayer, usePlayerLive } from "./PlayerContext";
import { commandKey } from "../keyboard";
import { QueuePanel } from "./QueuePanel";
import { useSeekDrag } from "./useSeekDrag";

const REPEAT_LABEL = {
  off: "player.repeatOff",
  all: "player.repeatAll",
  one: "player.repeatOne",
} as const;

// extra：下の列に足すボタン（スマホでは「プレイリストに追加」をここに並べ、画面の高さに収める）
export function NowControls({ extra }: { extra?: ReactNode } = {}) {
  const p = usePlayer();
  const { elapsed, duration } = usePlayerLive();
  // 再生位置のバーを動かしている間の位置
  const { dragAt, props: seekProps } = useSeekDrag(p.seek);
  const [queueOpen, setQueueOpen] = useState(false);
  const closeQueue = useCallback(() => setQueueOpen(false), []);

  const shownAt = dragAt ?? elapsed;
  const max = Math.max(duration, 0.1);
  const pct = Math.min(100, (shownAt / max) * 100);
  return (
    <div className="now-controls">
      <div className="now-seek">
        <input
          type="range"
          className="pl-range pl-seek"
          min={0}
          max={max}
          step={0.1}
          value={Math.min(shownAt, max)}
          style={{ "--pct": `${pct}%` } as CSSProperties}
          {...seekProps}
          aria-label={t("player.position")}
          aria-valuetext={`${formatTime(shownAt)} / ${formatTime(duration)}`}
        />
        <div className="now-seek-times" aria-hidden="true">
          <span>{formatTime(shownAt)}</span>
          <span>{formatTime(duration)}</span>
        </div>
      </div>

      <div className="now-transport">
        <button type="button" className={p.shuffle ? "pl-btn pl-mode on" : "pl-btn pl-mode"} onClick={p.toggleShuffle}
          aria-pressed={p.shuffle} aria-label={t("player.shuffle")} title={t(p.shuffle ? "player.shuffleOn" : "player.shuffleOff")}>
          <ModeFx state={p.shuffle ? "shuffle-on" : "shuffle-off"}>
            <ShuffleIcon />
          </ModeFx>
        </button>
        <button type="button" className="pl-btn" onClick={p.prev} disabled={!p.hasPrev}
          aria-label={t("player.prev")} title={t("player.prevHint", { key: commandKey("←") })}>
          <PrevIcon />
        </button>
        <button type="button" className="pl-btn pl-play" onClick={p.toggle}
          aria-label={t(p.isPlaying ? "player.pause" : "player.play")} title={t(p.isPlaying ? "player.pauseHint" : "player.playHint")}>
          {p.isPlaying ? <PauseIcon /> : <PlayIcon />}
        </button>
        <button type="button" className="pl-btn" onClick={p.next} disabled={!p.hasNext}
          aria-label={t("player.next")} title={t("player.nextHint", { key: commandKey("→") })}>
          <NextIcon />
        </button>
        <button type="button" className={p.repeat !== "off" ? "pl-btn pl-mode on" : "pl-btn pl-mode"} onClick={p.cycleRepeat}
          aria-label={t("player.repeat")} title={t("app.withKey", { label: t(REPEAT_LABEL[p.repeat]), key: "R" })}>
          <ModeFx state={`repeat-${p.repeat}`}>
            <RepeatIcon one={p.repeat === "one"} />
          </ModeFx>
        </button>
      </div>

      <div className="now-extras">
        <button type="button" className={queueOpen ? "pl-btn pl-mode pl-queue-btn on" : "pl-btn pl-mode pl-queue-btn"}
          onClick={() => setQueueOpen((v) => !v)} aria-expanded={queueOpen}
          aria-label={t("player.queue")} title={t("player.queue")}>
          <QueueIcon />
        </button>
        {/* D.P.G.K. の強さ（D.P.G.K.モードのときだけ出る） */}
        <DopagakiQuick className="pl-btn pl-mode" />
        {extra}
      </div>
      {queueOpen && <QueuePanel onClose={closeQueue} />}
    </div>
  );
}
