// 画面下部に常に出しておくプレーヤー（ウィンドウの横幅いっぱい）。どの画面にいても、再生を操作できる。
// 並び：左＝今の曲／中央＝操作ボタンと再生位置／右＝キューと音量（Spotify・Windows のメディア プレーヤーと同じ）。
// 中央の並びは シャッフル・前・再生・次・リピート：よく押す前・再生・次を隣どうしにし、たまに押す切り替えを外側に置く。
// 曲名を押すとその曲のアルバムへ（行を光らせる）、アーティスト名・アルバム名を押すとその画面へ移る（曲の表と同じ動き）。
// 根拠は docs/desktop-ux.md 6 章。
import { useState } from "react";
import type { CSSProperties } from "react";
import "./PlayerBar.css";
import { usePlayer, usePlayerLive } from "./PlayerContext";
import { formatTime } from "../screens/playback";
import { NextIcon, NoteIcon, PauseIcon, PlayIcon, PrevIcon, QueueIcon, RepeatIcon, ShuffleIcon, VolumeIcon } from "../icons";

// リピートの状態の説明（ボタンのヒントに出す）
const REPEAT_LABEL = {
  off: "リピート：オフ（押すと すべて）",
  all: "リピート：すべて（押すと 1 曲）",
  one: "リピート：1 曲（押すと オフ）",
} as const;

type Props = {
  onTitle: () => void; // 曲名：その曲のアルバムを開いて、行を光らせる
  onArtist: (name: string) => void;
  onAlbum: () => void;
  nowOpen: boolean; // 再生画面を開いているか
  onToggleNow: () => void; // ジャケットを押したとき、再生画面を開く／閉じる
  queueOpen: boolean;
  onToggleQueue: () => void;
};

export function PlayerBar({ onTitle, onArtist, onAlbum, nowOpen, onToggleNow, queueOpen, onToggleQueue }: Props) {
  const p = usePlayer();
  const { elapsed, duration, volume } = usePlayerLive();
  // シークバーをドラッグしている間の位置。離したときに初めて飛ぶ（ドラッグ中に何度も読み直さない）
  const [dragAt, setDragAt] = useState<number | null>(null);
  const [lastVolume, setLastVolume] = useState(0.7); // ミュートを戻すときの音量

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
    <footer className={p.current ? "player" : "player idle"} aria-label="プレーヤー">
      {/* ===== 左：今の曲 ===== */}
      <div className="pl-now">
        {/* ジャケット：曲があるときは押すと再生画面を開く（大きなジャケットへの入口を、小さなジャケットに置く） */}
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
            <button type="button" className="pl-title pl-link" title="この曲のアルバムを開く" onClick={onTitle}>
              {p.current.title}
            </button>
          ) : (
            <div className="pl-title">再生していません</div>
          )}
          {p.error ? (
            <div className="pl-sub pl-error" role="alert">
              {p.error}
            </div>
          ) : p.current ? (
            <div className="pl-sub">
              <button type="button" className="pl-link" title="アーティストを開く" onClick={() => p.current && onArtist(p.current.artist)}>
                {p.current.artist}
              </button>
              <span className="pl-dash"> — </span>
              <button type="button" className="pl-link" title="アルバムを開く" onClick={onAlbum}>
                {p.current.album}
              </button>
            </div>
          ) : (
            <div className="pl-sub">曲を選ぶと再生します</div>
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
          <button type="button" className="pl-btn" onClick={p.prev} disabled={!p.hasPrev} aria-label="前の曲" title="前の曲（⌘←）">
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
          <button type="button" className="pl-btn" onClick={p.next} disabled={!p.hasNext} aria-label="次の曲" title="次の曲（⌘→）">
            <NextIcon />
          </button>
          <button
            type="button"
            className={p.repeat !== "off" ? "pl-btn pl-mode on" : "pl-btn pl-mode"}
            onClick={p.cycleRepeat}
            aria-label={REPEAT_LABEL[p.repeat]}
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
          onClick={onToggleQueue}
          aria-expanded={queueOpen}
          aria-label="再生キュー"
          title={queueOpen ? "再生キューを閉じる" : "再生キューを開く"}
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
    </footer>
  );
}
