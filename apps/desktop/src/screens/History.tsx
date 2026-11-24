import { useEffect, useRef, useState } from "react";
import { loadHistoryPage } from "../history";
import type { HistoryRow, PlayedTrack } from "../history";
import { messageFor } from "../mujica";
import type { Track } from "../mujica";

type Props = {
  url: string;
  latest?: PlayedTrack;
  writeError?: string;
  onPlay: (tracks: Track[], index: number) => void;
};

const localDate = new Intl.DateTimeFormat("ja-JP", { dateStyle: "short", timeStyle: "short" });

function localPlayedAt(value: string) {
  // SQLite の CURRENT_TIMESTAMP はタイムゾーン表記のない UTC なので、端末の時刻へ明示的に変換する。
  const timestamp = value.includes("T") ? value : value.replace(" ", "T") + "Z";
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? value : localDate.format(date);
}

function combine(first: HistoryRow[], second: HistoryRow[]) {
  const known = new Set(first.map((entry) => entry.id));
  return [...first, ...second.filter((entry) => !known.has(entry.id))];
}

export function History({ url, latest, writeError, onPlay }: Props) {
  const [rows, setRows] = useState<HistoryRow[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const requestId = useRef(0);
  const latestSeen = useRef(latest);
  const duringRefresh = useRef<PlayedTrack[] | undefined>(undefined);
  const inFlight = useRef(false);

  useEffect(() => {
    const id = ++requestId.current;
    const arrivals: PlayedTrack[] = [];
    duringRefresh.current = arrivals;
    inFlight.current = true;
    setBusy(true);
    setError("");
    loadHistoryPage(url).then((page) => {
      if (requestId.current !== id) return;
      // 更新中に再生した曲も、一覧の先頭に残す。
      setRows(combine(arrivals, page.rows));
      setHasMore(page.hasMore);
    }).catch((reason) => {
      if (requestId.current === id) setError(messageFor(reason));
    }).finally(() => {
      if (requestId.current === id) {
        inFlight.current = false;
        duringRefresh.current = undefined;
        setBusy(false);
      }
    });
    return () => { requestId.current++; };
  }, [url, refresh]);

  useEffect(() => {
    if (latest && latestSeen.current !== latest) {
      duringRefresh.current?.unshift(latest);
      setRows((old) => combine([latest], old));
    }
    latestSeen.current = latest;
  }, [latest]);

  async function loadMore() {
    if (inFlight.current || !rows.length) return;
    const id = ++requestId.current;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const page = await loadHistoryPage(url, rows[rows.length - 1].id, rows);
      if (requestId.current !== id) return;
      setRows((old) => combine(old, page.rows));
      setHasMore(page.hasMore);
    } catch (reason) {
      if (requestId.current === id) setError(messageFor(reason));
    } finally {
      if (requestId.current === id) {
        inFlight.current = false;
        setBusy(false);
      }
    }
  }

  function playFrom(index: number) {
    // 他端末で登録解除された曲は再生順から除く。残りは履歴の表示順を引き継ぐ。
    const playable = rows.filter((entry): entry is PlayedTrack => !!entry.track);
    const position = playable.findIndex((entry) => entry.id === rows[index].id);
    if (position >= 0) onPlay(playable.map((entry) => entry.track), position);
  }

  return (
    <section className="screen" aria-label="共有の再生履歴">
      <div className="source-toolbar">
        <span className="muted">最近再生した順</span>
        <button className="secondary-button" disabled={busy} onClick={() => setRefresh((n) => n + 1)}>履歴を更新</button>
      </div>
      {writeError && <p className="error" role="alert">再生履歴の保存に失敗しました。{writeError}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="card table-card" aria-busy={busy}>
        <table className="data track-table" aria-label="再生履歴">
          <thead><tr><th scope="col">曲名</th><th scope="col" className="artist-col">アーティスト</th><th scope="col">再生日時</th></tr></thead>
          <tbody>
            {rows.map(({ id, track, played_at }, index) => (
              <tr key={id} className={track ? "track-row" : undefined}
                onClick={track ? () => playFrom(index) : undefined}>
                <td>{track ? (
                  <button className="track-name" onClick={(event) => { event.stopPropagation(); playFrom(index); }}
                    aria-label={`${track.title ?? "曲名なし"}を最初から再生`}>
                    <span className="track-title">
                      <strong>{track.title ?? "曲名なし"}</strong>
                      <small className="compact-artist">{track.artist ?? "アーティスト不明"}</small>
                    </span>
                  </button>
                ) : <span className="muted">曲情報を取得できませんでした</span>}</td>
                <td className="artist-col">{track?.artist ?? "—"}</td>
                <td className="tabular">{localPlayedAt(played_at)}</td>
              </tr>
            ))}
            {!rows.length && <tr className="empty-track"><td colSpan={3}>
              <strong>{busy ? "履歴を読み込み中…" : error ? "履歴を取得できません" : "まだ再生履歴がありません"}</strong>
            </td></tr>}
          </tbody>
        </table>
      </div>
      {hasMore && <button className="secondary-button more-tracks" disabled={busy} onClick={() => void loadMore()}>
        {busy ? "読み込み中…" : "以前の履歴を表示"}
      </button>}
    </section>
  );
}
