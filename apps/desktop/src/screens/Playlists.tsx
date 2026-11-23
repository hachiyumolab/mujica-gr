import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { formatTime, getTrack, listTracks, messageFor } from "../mujica";
import type { Track } from "../mujica";
import { createPlaylist, listPlaylists, removePlaylist, renamePlaylist, setPlaylistTracks } from "../playlists";
import type { Playlist } from "../playlists";
import "./Playlists.css";

type Props = {
  url: string;
  demo: boolean;
  demoLibrary: Track[];
  onPlay: (tracks: Track[], index: number) => void;
};
type Dialog = "create" | "rename" | "delete" | "add";

function Modal({ title, busy, onClose, children }: {
  title: string; busy: boolean; onClose: () => void; children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);
  return (
    <dialog ref={dialog} aria-labelledby="playlist-dialog-title" className="confirm-dialog playlist-dialog"
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}>
      <h2 id="playlist-dialog-title">{title}</h2>
      {children}
    </dialog>
  );
}

function TrackPicker({ url, demo, demoLibrary, busy, remaining, onAdd, onClose }: Omit<Props, "onPlay"> & {
  busy: boolean; remaining: number; onAdd: (tracks: Track[]) => void; onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const [page, setPage] = useState<{ items: Track[]; total: number }>();
  const [refresh, setRefresh] = useState(0);
  const [chosen, setChosen] = useState<Track[]>([]);
  const [error, setError] = useState("");
  const term = query.trim();
  // 「前へ」はAPIが返したページ幅に合わせるため、実際に訪れた開始位置へ戻す。
  const offsets = useRef<number[]>([]);

  useEffect(() => {
    let live = true;
    setPage(undefined);
    setError("");
    const timer = window.setTimeout(async () => {
      try {
        if (demo) {
          const items = demoLibrary.filter((track) => [track.title, track.artist, track.album].some(
            (field) => field?.toLowerCase().includes(term.toLowerCase())));
          setPage({ items, total: items.length });
        } else {
          const result = await listTracks(url, term, offset);
          if (live) setPage(result);
        }
      } catch (failure) {
        if (live) setError(messageFor(failure));
      }
    }, term ? 180 : 0);
    return () => { live = false; window.clearTimeout(timer); };
  }, [demo, demoLibrary, url, term, offset, refresh]);

  function toggle(track: Track) {
    setChosen((previous) => previous.some((entry) => entry.id === track.id)
      ? previous.filter((entry) => entry.id !== track.id)
      : [...previous, track]);
  }

  return (
    <>
      <input type="search" className="search" autoFocus placeholder="曲名・アーティスト・アルバムで検索"
        aria-label="追加する曲を検索" value={query} disabled={busy} onChange={(event) => {
          setQuery(event.target.value);
          offsets.current = [];
          setOffset(0);
        }} />
      {error && <div role="alert"><p className="error">{error}</p>
        <button className="secondary-button" onClick={() => setRefresh((count) => count + 1)}>再試行</button></div>}
      {!page && !error && <p role="status">曲を読み込み中…</p>}
      {page && <div className="playlist-picker">
        {page.items.length === 0 && <p>{term ? "一致する曲がありません。" : "ライブラリに曲がありません。"}</p>}
        {page.items.map((track) => {
          const checked = chosen.some((entry) => entry.id === track.id);
          return <label key={track.id}>
            <input type="checkbox" checked={checked} disabled={busy || (!checked && chosen.length >= remaining)}
              onChange={() => toggle(track)} />
            <span><strong>{track.title ?? "曲名なし"}</strong><small>{track.artist ?? "アーティスト不明"}</small></span>
          </label>;
        })}
        {(offset > 0 || page.items.length < page.total) && <div className="playlist-controls">
          <button className="secondary-button" disabled={busy || offset === 0} onClick={() => setOffset(offsets.current.pop() ?? 0)}>前へ</button>
          <span>{offset + (page.items.length ? 1 : 0)}–{offset + page.items.length} / {page.total} 曲</span>
          <button className="secondary-button" disabled={busy || !page.items.length || offset + page.items.length >= page.total}
            onClick={() => { offsets.current.push(offset); setOffset(offset + page.items.length); }}>次へ</button>
        </div>}
      </div>}
      <p role="status" className="muted">{chosen.length} 曲を選択</p>
      <div className="settings-actions">
        <button className="secondary-button" disabled={busy} onClick={onClose}>キャンセル</button>
        <button className="primary-button" disabled={busy || !chosen.length || chosen.length > remaining}
          onClick={() => onAdd(chosen)}>選んだ曲を追加</button>
      </div>
    </>
  );
}

export function Playlists({ url, demo, demoLibrary, onPlay }: Props) {
  const [lists, setLists] = useState<Playlist[]>();
  const [selectedId, setSelectedId] = useState("");
  const [reload, setReload] = useState(0);
  const [reading, setReading] = useState(true);
  const [readError, setReadError] = useState("");
  const [tracks, setTracks] = useState<Track[]>();
  const [trackError, setTrackError] = useState("");
  const [saving, setSaving] = useState(false);
  const savingLock = useRef(false);
  const cache = useRef(new Map<string, Track>());
  const [actionError, setActionError] = useState("");
  const [dialog, setDialog] = useState<Dialog>();
  const [name, setName] = useState("");
  const [editing, setEditing] = useState(false);
  const current = lists?.find((entry) => entry.id === selectedId);
  const ids = current?.track_ids;

  useEffect(() => {
    let live = true;
    setReading(true);
    setReadError("");
    cache.current.clear();
    void listPlaylists(url, demo).then((items) => {
      if (!live) return;
      setLists(items);
      setSelectedId((id) => items.some((entry) => entry.id === id) ? id : items[0]?.id ?? "");
    }).catch((failure) => { if (live) setReadError(messageFor(failure)); })
      .finally(() => { if (live) setReading(false); });
    return () => { live = false; };
  }, [url, demo, reload]);

  useEffect(() => {
    let live = true;
    setTracks(undefined);
    setTrackError("");
    if (!ids || reading) return;
    // 同じ曲の複数登録を許す。詳細は各IDを一度だけ取得し、表示時に元の順番へ戻す。
    async function loadTracks(trackIds: string[]) {
      const known = cache.current;
      if (demo) demoLibrary.forEach((track) => known.set(track.id, track));
      const missing = new Set(trackIds.filter((id) => !known.has(id)));
      if (!demo && missing.size <= 4) {
        const few = await Promise.all([...missing].map((id) => getTrack(url, id)));
        if (!live) return;
        few.forEach((track) => known.set(track.id, track));
      } else if (!demo && missing.size) {
        let start = 0;
        while (missing.size && live) {
          const page = await listTracks(url, "", start);
          if (!live) return;
          for (const track of page.items) {
            if (missing.delete(track.id)) known.set(track.id, track);
          }
          start += page.items.length;
          if (!page.items.length || start >= page.total) break;
        }
      }
      const result = trackIds.map((id) => known.get(id));
      if (!result.every((track) => track !== undefined)) throw new Error("曲の登録が変わりました。一覧を更新してください。");
      if (live) setTracks(result);
    }
    void loadTracks(ids).catch((failure) => { if (live) setTrackError(messageFor(failure)); });
    return () => { live = false; };
  }, [url, demo, demoLibrary, ids, reading]);

  function openDialog(next: Dialog) {
    setActionError("");
    setName(next === "rename" ? current?.name ?? "" : "");
    setDialog(next);
  }

  function refresh() {
    setActionError("");
    setReading(true);
    setReload((count) => count + 1);
  }

  async function save(action: () => Promise<Playlist | void>) {
    if (savingLock.current || reading) return;
    savingLock.current = true;
    setSaving(true);
    setActionError("");
    try {
      const updated = await action();
      if (updated) {
        setLists((previous = []) => previous.some((entry) => entry.id === updated.id)
          ? previous.map((entry) => entry.id === updated.id ? updated : entry) : [...previous, updated]);
        setSelectedId(updated.id);
      } else {
        const other = (lists ?? []).filter((entry) => entry.id !== selectedId);
        setLists(other);
        setSelectedId(other[0]?.id ?? "");
      }
      setDialog(undefined);
    } catch (failure) {
      setActionError(messageFor(failure));
    } finally {
      savingLock.current = false;
      setSaving(false);
    }
  }

  function changeTracks(next: string[]) {
    if (current) void save(() => setPlaylistTracks(url, demo, current, next));
  }

  function move(index: number, by: number) {
    if (!ids) return;
    const next = [...ids];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    changeTracks(next);
  }

  function choose(id: string) {
    setTracks(undefined);
    setSelectedId(id);
    setEditing(false);
    setActionError("");
  }

  const locked = saving || reading;
  const normalized = name.trim();
  const nameValid = normalized.length > 0 && [...normalized].length <= 200;
  const dialogTitle = dialog === "create" ? "新規プレイリスト" : dialog === "rename" ? "名前を変更"
    : dialog === "add" ? "ライブラリから曲を追加" : "プレイリストを削除";

  return (
    <section className="screen playlist-screen">
      <div className="playlist-toolbar">
        {!!lists?.length && <select value={selectedId} aria-label="プレイリストを選択" disabled={locked}
          onChange={(event) => choose(event.target.value)}>
          {lists.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}（{entry.track_ids.length} 曲）</option>)}
        </select>}
        <div className="playlist-controls">
          <button className="secondary-button" disabled={locked} onClick={refresh}>更新</button>
          <button className="primary-button" disabled={locked || !lists} onClick={() => openDialog("create")}>新規作成</button>
        </div>
      </div>
      {reading && <p role="status">プレイリストを読み込み中…</p>}
      {readError && <p role="alert" className="error">{readError}</p>}
      {!dialog && actionError && <p role="alert" className="error">{actionError}</p>}
      {lists?.length === 0 && !reading && <div className="card message-card"><p>プレイリストはまだありません。</p></div>}
      {current && <div className="card playlist-detail">
        <div className="playlist-heading">
          <h2>{current.name}</h2>
          <span className="muted">{ids?.length} 曲</span>
        </div>
        <div className="playlist-controls">
          <button className="primary-button" disabled={locked || current.track_ids.length >= 10000}
            onClick={() => openDialog("add")}>曲を追加</button>
          <button className="secondary-button" disabled={locked || !tracks?.length} aria-pressed={editing}
            onClick={() => setEditing((previous) => !previous)}>{editing ? "編集を終了" : "曲順を編集"}</button>
          <button className="secondary-button" disabled={locked} onClick={() => openDialog("rename")}>名前を変更</button>
          <button className="secondary-button" disabled={locked} onClick={() => openDialog("delete")}>削除</button>
        </div>
        {trackError && <p role="alert" className="error">{trackError}</p>}
        {!tracks && !trackError && !reading && <p role="status">曲を読み込み中…</p>}
        {tracks?.length === 0 && <p>曲を追加すると、ここに再生順で表示されます。</p>}
        {!!tracks?.length && <table className="data playlist-tracks" aria-label="プレイリストの曲">
          <thead><tr><th scope="col">順番</th><th scope="col">曲名</th>
            <th scope="col" className="playlist-time">時間</th>{editing && <th scope="col">操作</th>}</tr></thead>
          <tbody>{tracks.map((track, index) => <tr key={track.id + "-" + index} data-track-id={track.id}
            className="track-row" onClick={() => onPlay(tracks, index)}>
            <td className="tabular">{index + 1}</td>
            <td><button className="track-name" aria-label={`${index + 1}曲目の${track.title ?? "曲名なし"}を最初から再生`}
              onClick={(event) => { event.stopPropagation(); onPlay(tracks, index); }}>
              <span className="track-title"><strong>{track.title ?? "曲名なし"}</strong><small>{track.artist ?? "アーティスト不明"}</small></span>
            </button></td>
            <td className="tabular playlist-time">{formatTime(track.duration_ms / 1000)}</td>
            {editing && <td onClick={(event) => event.stopPropagation()}><div className="playlist-row-actions">
              <button className="track-action" aria-label={`${index + 1}曲目を上へ`} title="上へ"
                disabled={locked || index === 0} onClick={() => move(index, -1)}>↑</button>
              <button className="track-action" aria-label={`${index + 1}曲目を下へ`} title="下へ"
                disabled={locked || index === tracks.length - 1} onClick={() => move(index, 1)}>↓</button>
              <button className="track-action" aria-label={`${index + 1}曲目を外す`} title="この曲を外す"
                disabled={locked} onClick={() => changeTracks(current.track_ids.filter((_, position) => position !== index))}>−</button>
            </div></td>}
          </tr>)}</tbody>
        </table>}
      </div>}
      {dialog && <Modal title={dialogTitle} busy={saving} onClose={() => setDialog(undefined)}>
        {actionError && <p className="error" role="alert">{actionError}</p>}
        {(dialog === "create" || dialog === "rename") && <form onSubmit={(event) => {
          event.preventDefault();
          if (!nameValid) return;
          if (dialog === "create") void save(() => createPlaylist(url, demo, normalized));
          else if (current) void save(() => renamePlaylist(url, demo, current, normalized));
        }}>
          <label className="playlist-name-label">プレイリスト名
            <input autoFocus required className="search" value={name} disabled={saving} onChange={(event) => setName(event.target.value)} />
          </label>
          {[...normalized].length > 200 && <p className="error">名前は200文字以内で入力してください。</p>}
          <div className="settings-actions">
            <button type="button" className="secondary-button" disabled={saving} onClick={() => setDialog(undefined)}>キャンセル</button>
            <button className="primary-button" disabled={saving || !nameValid || (dialog === "rename" && normalized === current?.name)}>
              {dialog === "create" ? "作成" : "保存"}
            </button>
          </div>
        </form>}
        {dialog === "delete" && current && <>
          <p>「{current.name}」を削除します。ライブラリの曲は引き続き再生できます。</p>
          <div className="settings-actions">
            <button className="secondary-button" autoFocus disabled={saving} onClick={() => setDialog(undefined)}>キャンセル</button>
            <button className="primary-button" disabled={saving} onClick={() => void save(() => removePlaylist(url, demo, current.id))}>
              プレイリストを削除
            </button>
          </div>
        </>}
        {dialog === "add" && current && <TrackPicker url={url} demo={demo} demoLibrary={demoLibrary}
          busy={saving} remaining={10000 - current.track_ids.length} onClose={() => setDialog(undefined)}
          onAdd={(chosen) => {
            chosen.forEach((track) => cache.current.set(track.id, track));
            changeTracks([...current.track_ids, ...chosen.map((track) => track.id)]);
          }} />}
      </Modal>}
    </section>
  );
}
