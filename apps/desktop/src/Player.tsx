import { useEffect, useRef, useState } from "react";
import { demoAudio } from "./demo";
import { formatTime, listTracks, mediaUrl, messageFor } from "./mujica";
import { recordPlayback } from "./history";
import { useMediaSession } from "./useMediaSession";
import type { PlayedTrack } from "./history";
import type { Track } from "./mujica";

export type LibraryCursor = { query: string; offset: number };
type Selection = { queue: Track[]; index: number; cursor?: LibraryCursor };

export function usePlayback(url: string, demo: boolean) {
  const audio = useRef<HTMLAudioElement>(null);
  const objectUrl = useRef<string | undefined>(undefined);
  const playAttempt = useRef(0);
  const pendingHistory = useRef<Track | undefined>(undefined);
  const historySession = useRef(0);
  const historyWrites = useRef(Promise.resolve());
  const [latestHistory, setLatestHistory] = useState<PlayedTrack>();
  const [historyError, setHistoryError] = useState("");
  const selection = useRef<Selection>({ queue: [], index: -1 });
  const [{ queue, index, cursor }, setSelection] = useState(selection.current);
  const pendingPage = useRef<symbol | undefined>(undefined);
  const [loadingNext, setLoadingNext] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(0.75);
  const [error, setError] = useState("");
  const track = queue[index];

  useEffect(() => () => {
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
  }, []);

  function play(element: HTMLAudioElement) {
    const attempt = ++playAttempt.current;
    setError("");
    void element.play().then(() => {
      if (attempt !== playAttempt.current || !pendingHistory.current) return;
      const started = pendingHistory.current;
      pendingHistory.current = undefined;
      if (demo) return;
      const session = historySession.current;
      // 再生が始まってから記録し、素早く曲を切り替えてもサーバーへの記録順を守る。
      historyWrites.current = historyWrites.current.then(async () => {
        try {
          const entry = await recordPlayback(url, started);
          if (historySession.current === session) {
            setLatestHistory(entry);
            setHistoryError("");
          }
        } catch (reason) {
          if (historySession.current === session) setHistoryError(messageFor(reason));
        }
      });
    }).catch((failure: unknown) => {
      if (attempt !== playAttempt.current) return;
      if (failure instanceof DOMException && failure.name === "AbortError") return;
      setError("曲を再生できませんでした。接続と音声形式を確認してください。");
    });
  }

  function cancelPage() {
    pendingPage.current = undefined;
    setLoadingNext(false);
  }

  // ライブラリの続きがある場合だけ、選曲時点の検索条件と次の読み取り位置を保持する。
  function start(tracks: Track[], position: number, continuation?: LibraryCursor) {
    const next = tracks[position];
    const element = audio.current;
    if (!next || !element) return;

    cancelPage();
    const current = selection.current;
    const source = demo ? objectUrl.current : mediaUrl(url, next, "audio");
    if (next.id === current.queue[current.index]?.id && source && element.getAttribute("src") === source && !element.error) {
      element.currentTime = 0;
    } else {
      const oldUrl = objectUrl.current;
      objectUrl.current = demo ? demoAudio(next.id) : undefined;
      element.src = objectUrl.current ?? mediaUrl(url, next, "audio");
      if (oldUrl) URL.revokeObjectURL(oldUrl);
      setDuration(next.duration_ms / 1000);
    }
    selection.current = { queue: tracks, index: position, cursor: continuation };
    setSelection(selection.current);
    setSeconds(0);
    pendingHistory.current = next;
    play(element);
  }

  async function next() {
    const current = selection.current;
    if (current.index < 0 || pendingPage.current) return;
    if (current.index + 1 < current.queue.length) {
      start(current.queue, current.index + 1, current.cursor);
      return;
    }
    if (!current.cursor) return;

    const token = Symbol();
    pendingPage.current = token;
    setLoadingNext(true);
    setError("");
    const query = current.cursor.query;
    let offset = current.cursor.offset;
    try {
      while (pendingPage.current === token) {
        const page = await listTracks(url, query, offset);
        if (pendingPage.current !== token) return;
        const active = selection.current;
        // 別端末の追加でページがずれた場合、既に読み込んだ曲を重ねて再生しない。
        const known = new Set(active.queue.map((item) => item.id));
        const extra = page.items.filter((item) => !known.has(item.id));
        offset += page.items.length;
        const more = page.items.length > 0 && offset < page.total;
        if (extra.length) {
          start([...active.queue, ...extra], active.queue.length, more ? { query, offset } : undefined);
          return;
        }
        if (!more) {
          selection.current = { ...active, cursor: undefined };
          setSelection(selection.current);
          break;
        }
      }
    } catch (reason) {
      if (pendingPage.current === token) {
        setError(`次の曲を取得できませんでした。「次の曲」で再試行できます。${messageFor(reason)}`);
      }
    } finally {
      if (pendingPage.current === token) cancelPage();
    }
  }

  function reset(clearHistoryState = true) {
    cancelPage();
    playAttempt.current++;
    pendingHistory.current = undefined;
    if (clearHistoryState) {
      historySession.current++;
      historyWrites.current = Promise.resolve();
      setLatestHistory(undefined);
      setHistoryError("");
    }
    const element = audio.current;
    element?.pause();
    element?.removeAttribute("src");
    element?.load();
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    objectUrl.current = undefined;
    selection.current = { queue: [], index: -1 };
    setSelection(selection.current);
    setPlaying(false);
    setSeconds(0);
    setDuration(0);
    setError("");
  }

  function resume() {
    const element = audio.current;
    const current = selection.current;
    if (!element || current.index < 0) return;
    cancelPage();
    if (element.error || element.ended) start(current.queue, current.index, current.cursor);
    else if (element.paused) play(element);
  }

  function pause() {
    cancelPage();
    audio.current?.pause();
  }

  function toggle() {
    if (audio.current?.paused || audio.current?.error || audio.current?.ended) resume();
    else pause();
  }

  function previous() {
    const current = selection.current;
    start(current.queue, Math.max(current.index - 1, 0), current.cursor);
  }

  function updateTrack(updated: Track) {
    const current = selection.current;
    if (!current.queue.some((entry) => entry.id === updated.id)) return;
    const selected = current.queue[current.index];
    if (selected?.id === updated.id && selected.source_path !== updated.source_path && audio.current) {
      // 同じ曲IDでも音声本体が変わるため、古いバッファを破棄する。
      cancelPage();
      playAttempt.current++;
      pendingHistory.current = updated;
      audio.current.pause();
      audio.current.src = mediaUrl(url, updated, "audio");
      audio.current.load();
      setSeconds(0);
      setDuration(updated.duration_ms / 1000);
      setPlaying(false);
      setError("");
    }
    selection.current = {
      ...current,
      queue: current.queue.map((entry) => entry.id === updated.id ? updated : entry),
    };
    setSelection(selection.current);
  }

  function forgetTrack(id: string) {
    // APIの応答を待つ間に次の曲へ進むことがあるので、操作時点のキューを読む。
    const current = selection.current;
    if (!current.queue.some((entry) => entry.id === id)) return;
    if (current.queue[current.index]?.id === id) {
      reset(false);
      return;
    }
    const retryNext = !!pendingPage.current;
    cancelPage();
    selection.current = {
      queue: current.queue.filter((entry) => entry.id !== id),
      index: current.queue.slice(0, current.index).filter((entry) => entry.id !== id).length,
      // ライブラリのキューには各曲が一度だけ含まれる。削除された分だけ続きが前にずれる。
      cursor: current.cursor && { ...current.cursor, offset: current.cursor.offset - 1 },
    };
    setSelection(selection.current);
    if (retryNext) void next();
  }

  function syncTime(element: HTMLAudioElement) {
    setSeconds(element.currentTime);
    if (Number.isFinite(element.duration)) setDuration(element.duration);
  }

  function seek(value: number) {
    if (audio.current && Number.isFinite(audio.current.duration)) {
      audio.current.currentTime = value;
      setSeconds(value);
    }
  }

  function changeVolume(value: number) {
    if (audio.current) audio.current.volume = value;
    setVolume(value);
  }

  const hasNext = index >= 0 && (index + 1 < queue.length || !!cursor);
  useMediaSession({
    audio, track, playing, hasNext,
    artwork: !demo && track?.has_cover ? mediaUrl(url, track, "cover") : undefined,
    actions: { play: resume, pause, stop: () => reset(false), nexttrack: next, previoustrack: previous },
  });

  return {
    audio, track, playing, seconds, duration, volume, error, latestHistory, historyError,
    hasNext, loadingNext,
    start, reset, toggle, syncTime, seek, changeVolume, setPlaying, forgetTrack, updateTrack,
    previous, next,
    onError: () => {
      if (audio.current?.getAttribute("src") && audio.current.error) {
        setPlaying(false);
        setError("音声を読み込めません。サーバーの接続と音声形式を確認してください。");
      }
    },
  };
}

export function Player({ playback, url, demo }: {
  playback: ReturnType<typeof usePlayback>;
  url: string;
  demo: boolean;
}) {
  const { track, playing, seconds, duration } = playback;

  // 表示画面が切り替わっても audio 要素を保持し、再生を続ける。
  return (
    <div className="player-bar" aria-label="再生プレーヤー">
      <audio
        ref={playback.audio}
        preload="metadata"
        onLoadedMetadata={(event) => {
          event.currentTarget.volume = playback.volume;
          playback.syncTime(event.currentTarget);
        }}
        onTimeUpdate={(event) => playback.syncTime(event.currentTarget)}
        onPlaying={() => playback.setPlaying(true)}
        onPause={() => playback.setPlaying(false)}
        onEnded={() => { playback.setPlaying(false); void playback.next(); }}
        onError={playback.onError}
      />
      <div className="now-playing">
        {track?.has_cover && !demo
          ? <img className="cover-placeholder" src={mediaUrl(url, track, "cover")} alt="" />
          : <span className="cover-placeholder" aria-hidden="true">♫</span>}
        <div className="now-playing-text">
          <strong>{track ? track.title ?? "曲名なし" : "再生する曲を選んでください"}</strong>
          {track?.artist && <span className="muted">{track.artist}</span>}
        </div>
      </div>
      <div className="player-controls">
        <button title="前の曲" aria-label="前の曲" disabled={!track} onClick={playback.previous}>|◀</button>
        <button
          className="play-button"
          title={playing ? "一時停止" : "再生"}
          aria-label={playing ? "一時停止" : "再生"}
          disabled={!track}
          onClick={playback.toggle}
        >
          {playing ? "Ⅱ" : "▶"}
        </button>
        <button title="次の曲" aria-label="次の曲" disabled={!playback.hasNext || playback.loadingNext} aria-busy={playback.loadingNext}
          onClick={() => void playback.next()}>{playback.loadingNext ? "…" : "▶|"}</button>
      </div>
      <div className="progress-area">
        <span>{formatTime(seconds)}</span>
        <input
          type="range"
          min="0"
          max={duration}
          step="0.1"
          value={Math.min(seconds, duration)}
          disabled={!track || !duration}
          aria-label="再生位置"
          onChange={(event) => playback.seek(event.target.valueAsNumber)}
        />
        <span>{formatTime(duration)}</span>
      </div>
      <label className="player-volume">
        音量
        <input
          aria-label="音量"
          type="range"
          min="0"
          max="1"
          step="0.01"
          value={playback.volume}
          onChange={(event) => playback.changeVolume(event.target.valueAsNumber)}
        />
      </label>
      {playback.error && <p className="player-error error" role="alert">{playback.error}</p>}
    </div>
  );
}
