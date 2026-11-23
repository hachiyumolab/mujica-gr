import { useEffect, useRef, useState } from "react";
import { formatTime, listTracks, mediaUrl, messageFor } from "../mujica";
import type { Track } from "../mujica";
import { TrackFile } from "./TrackFile";
import type { LibraryCursor } from "../Player";

type Props = {
  url: string;
  demo: boolean;
  demoLibrary: Track[];
  activeId: string | undefined;
  playing: boolean;
  onPlay: (tracks: Track[], index: number, cursor?: LibraryCursor) => void;
  onAdd: () => void;
  onUpdated: (track: Track) => void;
  onRemove: (track: Track) => Promise<void>;
};

export function Home({ url, demo, demoLibrary, activeId, playing, onPlay, onAdd, onRemove, onUpdated }: Props) {
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState<{ query: string; count: number }>();
  const [pageSize, setPageSize] = useState(0);
  const [retry, setRetry] = useState(0);
  const [remote, setRemote] = useState<{ query: string; items: Track[]; total: number; count: number }>();
  const [failure, setFailure] = useState<string>();
  const dialog = useRef<HTMLDialogElement>(null);
  const [fileTarget, setFileTarget] = useState<Track>();
  const [fileChanged, setFileChanged] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<Track>();
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState("");
  const term = query.trim();
  const extraPages = limit?.query === term ? limit.count : 0;

  useEffect(() => {
    if (demo || !url) return;
    let live = true;
    const timer = window.setTimeout(async () => {
      setFailure(undefined);
      try {
        const previous = remote?.query === term && remote.count + 1 === extraPages ? remote.items : [];
        const page = await listTracks(url, term, previous.length);
        if (live) {
          setRemote({ query: term, items: [...previous, ...page.items], total: page.total, count: extraPages });
          setPageSize(page.items.length);
        }
      } catch (error) {
        if (live) setFailure(messageFor(error));
      }
    }, term ? 220 : 0);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
    // 読み込み済みの項目は「さらに表示」時のみ引き継ぐ。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, demo, term, extraPages, retry]);

  const current = remote?.query === term ? remote : undefined;
  const tracks = demo ? demoLibrary.filter((track) =>
    [track.title, track.artist, track.album].some((value) => value?.toLowerCase().includes(term.toLowerCase())))
    : current?.items ?? [];
  const total = demo ? tracks.length : current?.total ?? 0;
  const loading = !demo && !failure && current?.count !== extraPages;

  function playFrom(index: number) {
    const more = !demo && pageSize > 0 && tracks.length < total;
    onPlay(tracks, index, more ? { query: term, offset: tracks.length } : undefined);
  }

  async function confirmRemove() {
    if (!removeTarget) return;
    setRemoving(true);
    setRemoveError("");
    try {
      await onRemove(removeTarget);
      const id = removeTarget.id;
      if (!demo) {
        setRemote((page) => page && ({
          ...page,
          items: page.items.filter((track) => track.id !== id),
          total: Math.max(0, page.total - 1),
        }));
      }
      dialog.current?.close();
    } catch (error) {
      setRemoveError(messageFor(error));
    } finally {
      setRemoving(false);
    }
  }

  return (
    <section className="screen library-screen">
      <div className="library-toolbar">
        <input
          className="search library-search"
          type="search"
          value={query}
          onChange={(event) => { setFailure(undefined); setQuery(event.target.value); }}
          placeholder="曲名・アーティスト・アルバムで検索"
          aria-label="曲を検索"
        />
        <span className="muted library-count">{total} 曲</span>
        <button className="primary-button" onClick={onAdd}>＋ 曲を追加</button>
      </div>

      {failure && (
        <div className="card message-card">
          <p className="error" role="alert">{failure}</p>
          <button className="secondary-button" onClick={() => { setFailure(undefined); setRetry((value) => value + 1); }}>
            再試行
          </button>
        </div>
      )}

      <div className="card table-card" aria-busy={loading}>
        <table className={demo ? "data track-table" : "data track-table with-file-actions"} aria-label="ライブラリの曲">
          <thead>
            <tr><th scope="col">曲名</th><th scope="col" className="artist-col">アーティスト</th><th scope="col" className="album-col">アルバム</th><th scope="col" className="duration-col">時間</th><th scope="col" className="track-actions"><span className="sr-only">操作</span></th></tr>
          </thead>
          <tbody>
            {tracks.map((track, index) => (
              <tr
                key={track.id}
                className={track.id === activeId ? "track-row current-track" : "track-row"}
                onClick={() => playFrom(index)}
              >
                <td>
                  <button
                    className="track-name"
                    aria-label={`${track.title ?? "曲名なし"}を最初から再生`}
                    onClick={(event) => { event.stopPropagation(); playFrom(index); }}
                  >
                    {track.has_cover && !demo
                      ? <img className="track-cover" src={mediaUrl(url, track, "cover")} alt="" loading="lazy" />
                      : <span className="track-cover" aria-hidden="true">{track.id === activeId && playing ? "▶" : "♫"}</span>}
                    <span className="track-title">
                      <strong>{track.title ?? "曲名なし"}</strong>
                      <small className="compact-artist">{track.artist ?? "アーティスト不明"}</small>
                      {track.source_missing && <small>参照切れ</small>}
                    </span>
                  </button>
                </td>
                <td className="artist-col">{track.artist ?? "—"}</td>
                <td className="album-col">{track.album ?? "—"}</td>
                <td className="tabular duration-col">{formatTime(track.duration_ms / 1000)}</td>
                <td className="track-actions">
                  <div className="track-action-group">
                    {!demo && (
                      <button className="track-action" title="曲のファイル" aria-label={`${track.title ?? "曲名なし"}のファイル情報`}
                        disabled={loading}
                        onClick={(event) => {
                          event.stopPropagation();
                          setFileChanged(false);
                          setFileTarget(track);
                        }}>
                        <span aria-hidden="true">⋯</span>
                      </button>
                    )}
                    <button
                      className="track-action"
                      disabled={loading}
                      title="ライブラリから外す"
                      aria-label={`${track.title ?? "曲名なし"}をライブラリから外す`}
                      onClick={(event) => {
                        event.stopPropagation();
                        setRemoveTarget(track);
                        setRemoveError("");
                        dialog.current?.showModal();
                      }}
                    >
                      <span aria-hidden="true">−</span>
                    </button>
                  </div>
                </td>
              </tr>
            ))}
            {tracks.length === 0 && (
              <tr className="empty-track">
                <td colSpan={5}>
                  <span className="music-note" aria-hidden="true">♫</span>
                  <strong>{loading ? "曲を読み込み中…" : failure ? "曲を取得できません" : term ? "一致する曲がありません" : "ライブラリはまだ空です"}</strong>
                  {!loading && !failure && !term && (
                    <p><button className="text-button" onClick={onAdd}>Qi Driveから曲を追加</button></p>
                  )}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {!demo && tracks.length > 0 && tracks.length < total && pageSize > 0 && (
        <button className="secondary-button more-tracks" disabled={loading || !!failure} onClick={() => setLimit({ query: term, count: extraPages + 1 })}>
          {loading ? "読み込み中…" : `さらに表示（${tracks.length} / ${total}）`}
        </button>
      )}
      {fileTarget && (
        <TrackFile url={url} track={fileTarget}
          onUpdated={(updated) => {
            setFileTarget(updated);
            setFileChanged(true);
            setRemote((page) => page && ({
              ...page, items: page.items.map((item) => item.id === updated.id ? updated : item),
            }));
            onUpdated(updated);
          }}
          onClose={() => {
            setFileTarget(undefined);
            if (fileChanged && term) {
              setLimit(undefined);
              setRetry((value) => value + 1);
            }
          }}
        />
      )}
      <dialog
        className="confirm-dialog"
        ref={dialog}
        aria-labelledby="remove-title"
        onCancel={(event) => { if (removing) event.preventDefault(); }}
      >
        <h2 id="remove-title">ライブラリから外す</h2>
        <p>「{removeTarget?.title ?? "曲名なし"}」をライブラリから外します。Qi Driveの音声ファイルは残ります。</p>
        {removeError && <p className="error" role="alert">{removeError}</p>}
        <div className="settings-actions">
          <button className="secondary-button" autoFocus disabled={removing} onClick={() => dialog.current?.close()}>キャンセル</button>
          <button className="primary-button" disabled={removing} onClick={() => void confirmRemove()}>
            {removing ? "処理中…" : "ライブラリから外す"}
          </button>
        </div>
      </dialog>
    </section>
  );
}
