// 画面下部に常に出しておくプレーヤー。どの画面にいても、再生・一時停止・曲送り・シーク・音量を操作できる。
// 並び：左＝今の曲／中央＝操作ボタンと再生位置／右＝音量（一般的な音楽アプリと同じ配置）。
import { useCallback, useRef, useState } from "react";
import type { CSSProperties } from "react";
import "./PlayerBar.css";
import { usePlayer, usePlayerLive } from "./PlayerContext";
import { formatTime } from "../screens/playback";
import { NextIcon, NoteIcon, PauseIcon, PlayIcon, PrevIcon, QueueIcon, RepeatIcon, ShuffleIcon, VolumeIcon } from "../icons";
import { QueuePanel } from "./QueuePanel";
import { useSwipe } from "../useSwipe";
import { SwipeHint } from "../SwipeHint";

// リピートの状態の説明（ボタンのヒントに出す）
const REPEAT_LABEL = {
  off: "リピート：オフ",
  all: "リピート：すべて",
  one: "リピート：1 曲",
} as const;

type Props = {
  onReveal: (id: string) => void; // 曲名を押したとき、ライブラリのその曲の場所を見せる
  nowOpen: boolean; // 再生画面を開いているか
  onToggleNow: () => void; // ジャケットを押したとき、再生画面を開く／閉じる
};

export function PlayerBar({ onReveal, nowOpen, onToggleNow }: Props) {
  const p = usePlayer();
  // プレーヤーの上で 2 本指を横に払うと、曲送り（指を左へ＝次の曲、右へ＝前の曲。ミュージックのミニプレーヤーと同じ）
  const barRef = useRef<HTMLElement>(null);
  const swipe = useSwipe(barRef, {
    enabled: true,
    canSwipe: () => !!p.current,
    onSwipe: (dir) => (dir === "left" ? p.next() : p.prev()),
  });
  const { elapsed, duration, volume } = usePlayerLive();
  // シークバーをドラッグしている間の位置。離したときに初めて飛ぶ（ドラッグ中に何度も読み直さない）
  const [dragAt, setDragAt] = useState<number | null>(null);
  const [lastVolume, setLastVolume] = useState(0.7); // ミュートを戻すときの音量
  const [queueOpen, setQueueOpen] = useState(false); // 再生キューの一覧を開いているか
  const closeQueue = useCallback(() => setQueueOpen(false), []);

  const shownAt = dragAt ?? elapsed;
  const max = Math.max(duration, 0.1);
  const pct = Math.min(100, (shownAt / max) * 100);

  function commitSeek() {
    if (dragAt !== null) p.seek(dragAt);
    setDragAt(null);
  }

  function toggleMute() {
    if (volume > 0) {
      setLastVolume(volume);
      p.setVolume(0);
    } else {
      p.setVolume(lastVolume > 0 ? lastVolume : 0.7);
    }
  }

  return (
    <footer ref={barRef} className={p.current ? "player" : "player idle"} aria-label="プレーヤー">
      <SwipeHint progress={swipe} label={{ right: "前の曲", left: "次の曲" }} compact />
      {/* ===== 左：今の曲 ===== */}
      <div className="pl-now">
        {/* ジャケット：曲があるときは押すと再生画面を開く */}
        <button
          type="button"
          className={nowOpen ? "pl-art on" : "pl-art"}
          disabled={!p.current}
          onClick={onToggleNow}
          aria-pressed={nowOpen}
          aria-label={nowOpen ? "再生画面を閉じる" : "再生画面を開く"}
          title={nowOpen ? "再生画面を閉じる" : "再生画面を開く"}
        >
          {p.current?.art ? <img src={p.current.art} alt="" /> : <NoteIcon />}
        </button>
        <div className="pl-meta">
          {p.current ? (
            <button
              type="button"
              className="pl-title pl-reveal"
              title="ライブラリでこの曲を表示"
              onClick={() => p.current && onReveal(p.current.id)}
            >
              {p.current.title}
            </button>
          ) : (
            <div className="pl-title">再生していません</div>
          )}
          {p.error ? (
            <div className="pl-sub pl-error" role="alert" title={p.error}>
              {p.error}
            </div>
          ) : (
            <div className="pl-sub" title={p.current ? `${p.current.artist} — ${p.current.album}` : undefined}>
              {p.current ? `${p.current.artist} — ${p.current.album}` : "曲を選ぶと再生します"}
            </div>
          )}
        </div>
      </div>

      {/* ===== 中央：操作ボタンと再生位置 ===== */}
      <div className="pl-center">
        <div className="pl-btns">
          <button
            type="button"
            className={p.shuffle ? "pl-btn pl-mode on" : "pl-btn pl-mode"}
            onClick={p.toggleShuffle}
            aria-pressed={p.shuffle}
            aria-label="シャッフル"
            title={p.shuffle ? "シャッフル：オン" : "シャッフル：オフ"}
          >
            <ShuffleIcon />
          </button>
          <button
            type="button"
            className="pl-btn"
            onClick={p.prev}
            disabled={!p.hasPrev}
            aria-label="前の曲"
            title="前の曲（⌘←）"
          >
            <PrevIcon />
          </button>
          <button
            type="button"
            className="pl-btn pl-play"
            onClick={p.toggle}
            aria-label={p.isPlaying ? "一時停止" : "再生"}
            title={p.isPlaying ? "一時停止（スペース）" : "再生（スペース）"}
          >
            {p.isPlaying ? <PauseIcon /> : <PlayIcon />}
          </button>
          <button
            type="button"
            className="pl-btn"
            onClick={p.next}
            disabled={!p.hasNext}
            aria-label="次の曲"
            title="次の曲（⌘→）"
          >
            <NextIcon />
          </button>
          <button
            type="button"
            className={p.repeat !== "off" ? "pl-btn pl-mode on" : "pl-btn pl-mode"}
            onClick={p.cycleRepeat}
            aria-label="リピート"
            title={REPEAT_LABEL[p.repeat]}
          >
            <RepeatIcon one={p.repeat === "one"} />
          </button>
        </div>
        <div className="pl-progress">
          <span className="pl-time">{formatTime(shownAt)}</span>
          <input
            type="range"
            className="pl-range pl-seek"
            min={0}
            max={max}
            step={0.1}
            value={Math.min(shownAt, max)}
            disabled={!p.current}
            style={{ "--pct": `${pct}%` } as CSSProperties}
            onChange={(e) => setDragAt(Number(e.target.value))}
            onPointerUp={commitSeek}
            onKeyUp={commitSeek}
            onBlur={commitSeek}
            aria-label="再生位置"
            aria-valuetext={`${formatTime(shownAt)} / ${formatTime(duration)}`}
          />
          <span className="pl-time">{formatTime(duration)}</span>
        </div>
      </div>

      {/* ===== 右：キューと音量 ===== */}
      <div className="pl-vol">
        <button
          type="button"
          className={queueOpen ? "pl-btn pl-mode pl-queue-btn on" : "pl-btn pl-mode pl-queue-btn"}
          onClick={() => setQueueOpen((v) => !v)}
          aria-expanded={queueOpen}
          aria-label="再生キュー"
          title="再生キュー"
        >
          <QueueIcon />
        </button>
        <button
          type="button"
          className="pl-btn pl-mute"
          onClick={toggleMute}
          aria-label={volume > 0 ? "消音" : "消音を解除"}
          title={volume > 0 ? "消音" : "消音を解除"}
        >
          <VolumeIcon level={volume} />
        </button>
        <input
          type="range"
          className="pl-range"
          min={0}
          max={1}
          step={0.01}
          value={volume}
          style={{ "--pct": `${volume * 100}%` } as CSSProperties}
          onChange={(e) => p.setVolume(Number(e.target.value))}
          aria-label="音量"
        />
      </div>
      {queueOpen && <QueuePanel onClose={closeQueue} />}
    </footer>
  );
}
