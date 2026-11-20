import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";

type Track = { id: string; title: string | null; artist: string | null; album: string | null; source_path: string; source_missing: boolean };
type Entry = { name: string; kind: "file" | "folder" };
type FileList = { entries: Entry[] };
type TrackList = { items: Track[]; total: number };

async function request<T>(baseUrl: string, endpoint: string, method = "GET", body?: unknown): Promise<T> {
  return invoke<T>("library_request", { baseUrl, endpoint, method, body: body ?? null });
}

function serverAddress(value: string): string {
  const url = new URL(value.trim());
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
      url.pathname !== "/" || url.search || url.hash) {
    throw new Error("URL は http://ホスト:ポート の形式で入力してください");
  }
  return url.origin;
}

export function Home() {
  const [draftUrl, setDraftUrl] = useState(() => localStorage.getItem("mujica:server") ?? "http://127.0.0.1:3920");
  const [baseUrl, setBaseUrl] = useState(() => localStorage.getItem("mujica:server") ?? "");
  const [tracks, setTracks] = useState<Track[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [folder, setFolder] = useState("");
  const [entries, setEntries] = useState<Entry[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [playing, setPlaying] = useState<Track | null>(null);
  const [playSequence, setPlaySequence] = useState(0);
  const historyRecorded = useRef(false);

  async function refreshLibrary(server: string, page: number) {
    const result = await request<TrackList>(server, `/api/v1/library/tracks?limit=100&offset=${page}`);
    setTracks(result.items);
    setTotal(result.total);
  }

  async function openFolder(server: string, path: string) {
    const result = await request<FileList>(server, `/api/v1/source/files?path=${encodeURIComponent(path)}`);
    setEntries(result.entries);
    setFolder(path);
  }

  useEffect(() => {
    if (!baseUrl) return;
    let current = true;
    request<TrackList>(baseUrl, `/api/v1/library/tracks?limit=100&offset=${offset}`).then((library) => {
      if (!current) return;
      setTracks(library.items);
      setTotal(library.total);
      setError("");
    }).catch((reason: unknown) => { if (current) setError(String(reason)); });
    return () => { current = false; };
  }, [baseUrl, offset]);

  useEffect(() => {
    if (!baseUrl) return;
    let current = true;
    request<FileList>(baseUrl, "/api/v1/source/files?path=").then((files) => {
      if (!current) return;
      setEntries(files.entries);
      setFolder("");
    }).catch((reason: unknown) => { if (current) setError(String(reason)); });
    return () => { current = false; };
  }, [baseUrl]);

  async function connect(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const server = serverAddress(draftUrl);
      const health = await request<{ service: string }>(server, "/api/v1/health");
      if (health.service !== "mujica-server") throw new Error("Mujica サーバーではありません");
      await Promise.all([refreshLibrary(server, 0), openFolder(server, "")]);
      localStorage.setItem("mujica:server", server);
      setDraftUrl(server);
      setOffset(0);
      setBaseUrl(server);
      setPlaying(null);
      setNotice("接続しました");
    } catch (reason) { setError(String(reason)); } finally { setBusy(false); }
  }

  async function browse(path: string) {
    setError("");
    try { await openFolder(baseUrl, path); } catch (reason) { setError(String(reason)); }
  }

  async function addFile(path: string) {
    setBusy(true);
    setError("");
    try {
      await request(baseUrl, "/api/v1/library/tracks", "POST", { path });
      await refreshLibrary(baseUrl, offset);
      setNotice("ライブラリに追加しました");
    } catch (reason) { setError(String(reason)); } finally { setBusy(false); }
  }

  async function remove(track: Track) {
    if (!window.confirm("ライブラリからこの曲を外しますか？")) return;
    setBusy(true);
    setError("");
    try {
      await request(baseUrl, `/api/v1/library/tracks/${encodeURIComponent(track.id)}`, "DELETE");
      if (playing?.id === track.id) setPlaying(null);
      if (tracks.length === 1 && offset > 0) setOffset(Math.max(0, offset - 100));
      else await refreshLibrary(baseUrl, offset);
      setNotice("ライブラリから外しました");
    } catch (reason) { setError(String(reason)); } finally { setBusy(false); }
  }

  return (
    <section className="screen library-screen">
      <form className="card library-connect" onSubmit={connect}>
        <label htmlFor="server-url">Mujica サーバー</label>
        <div className="library-row">
          <input id="server-url" value={draftUrl} onChange={(event) => setDraftUrl(event.target.value)} placeholder="http://100.x.x.x:3920" />
          <button type="submit" disabled={busy}>接続</button>
        </div>
      </form>
      {error && <p role="alert" className="library-error">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {baseUrl && <>
        <div className="card library-panel">
          <h2>ライブラリ <small>{total} 曲</small></h2>
          {tracks.length === 0 && <p>曲がありません。Qi Drive から曲を追加してください。</p>}
          <ul className="library-list">
            {tracks.map((track) => <li key={track.id} className="library-track">
              <button className="library-track-name" onClick={() => { setError(""); historyRecorded.current = false; setPlaying(track); setPlaySequence((value) => value + 1); }}>
                <strong>{track.title || track.source_path.split("/").pop()}</strong>
                <span>{track.artist || "アーティスト不明"}{track.album ? ` · ${track.album}` : ""}{track.source_missing ? " · ファイルが見つかりません" : ""}</span>
              </button>
              <button onClick={() => remove(track)} disabled={busy}>外す</button>
            </li>)}
          </ul>
          <div className="library-row">
            <button onClick={() => setOffset(Math.max(0, offset - 100))} disabled={offset === 0}>前へ</button>
            <span>{total ? offset + 1 : 0}–{Math.min(offset + tracks.length, total)} / {total}</span>
            <button onClick={() => setOffset(offset + 100)} disabled={offset + 100 >= total}>次へ</button>
          </div>
          {playing && <div className="library-player">
            <p>再生中: {playing.title || playing.source_path.split("/").pop()}</p>
            <audio key={playSequence} controls autoPlay src={`${baseUrl}/api/v1/library/tracks/${encodeURIComponent(playing.id)}/audio`}
              onPlaying={() => {
                if (historyRecorded.current) return;
                historyRecorded.current = true;
                request(baseUrl, "/api/v1/history", "POST", { track_id: playing.id })
                  .catch(() => { historyRecorded.current = false; setError("再生履歴を記録できませんでした。"); });
              }}
              onError={() => setError("再生できませんでした。ファイルと接続を確認してください。")} />
          </div>}
        </div>
        <div className="card library-panel">
          <h2>Qi Drive から追加</h2>
          <div className="library-row">
            <button onClick={() => browse(folder.split("/").slice(0, -1).join("/"))} disabled={!folder}>上へ</button>
            <span>{folder ? `/ ${folder}` : "/"}</span>
          </div>
          <ul className="library-list">
            {entries.map((entry) => {
              const path = folder ? `${folder}/${entry.name}` : entry.name;
              return <li key={entry.name} className="library-track">
                <span>{entry.kind === "folder" ? "📁 " : "♫ "}{entry.name}</span>
                {entry.kind === "folder"
                  ? <button onClick={() => browse(path)}>開く</button>
                  : <button disabled={busy} onClick={() => addFile(path)}>追加</button>}
              </li>;
            })}
          </ul>
          {entries.length === 0 && <p>このフォルダは空です。</p>}
        </div>
      </>}
    </section>
  );
}
