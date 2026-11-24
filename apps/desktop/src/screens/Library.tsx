// ライブラリ画面。
// Mujica API の曲一覧を表示し、音声は API 経由の URL を <audio> 要素で再生する。
// 検索は API 側で行う（検索語は少し待ってから送る）。
import { useEffect, useRef, useState } from "react";
import "./Library.css";
import { listPlaylists, listTracks, type Playlist } from "../qiDrive/client";
import { loadBaseUrl } from "../qiDrive/settings";
import { audioUrl, fetchAllTracks, playlistTracks, toTrack, type Track } from "./libraryData";
import { nextIndex, prevIndex, formatTime } from "./playback";

const PAGE_SIZE = 500; // 一覧 API が 1 回で返せる上限。続きは offset を進めて読む
const SEARCH_DELAY_MS = 300; // 検索語を入力してから送るまでの待ち時間

// サイドバーの項目。`pl:` の後ろはプレイリストの ID。
// 曲・アルバム・アーティストは今は同じ一覧（絞り込みは検索語で行う）。
type SourceKey = "songs" | "albums" | "artists" | `pl:${string}`;

const SOURCES: { key: SourceKey; label: string }[] = [
  { key: "songs", label: "曲" },
  { key: "albums", label: "アルバム" },
  { key: "artists", label: "アーティスト" },
];

export function Library() {
  const [baseUrl] = useState(loadBaseUrl); // Mujica API の接続先（Qi Drive 画面の設定と同じ）
  const [source, setSource] = useState<SourceKey>("songs");
  const [query, setQuery] = useState(""); // 入力中の検索語
  const [search, setSearch] = useState(""); // API に送る検索語（入力が止まってから）
  const [tracks, setTracks] = useState<Track[]>([]);
  const [total, setTotal] = useState(0);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null); // 再生中の曲
  const [isPlaying, setIsPlaying] = useState(false);
  const [elapsed, setElapsed] = useState(0); // 再生位置（秒）
  const [volume, setVolume] = useState(0.7);
  const audioRef = useRef<HTMLAudioElement>(null);

  // 検索語は入力が止まってから送る
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(query.trim()), SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [query]);

  // 一覧を読む（接続先か検索語が変わったとき）。古い応答は捨てる
  useEffect(() => {
    if (!baseUrl) return;
    let live = true;
    setLoading(true);
    setError(null);
    // 総数に達するまで、ページを続けて読む。読んだ分から順に表示する
    fetchAllTracks(
      (offset, limit) => listTracks(baseUrl, search, limit, offset),
      PAGE_SIZE,
      () => !live,
      (loaded) => {
        if (!live) return;
        setTracks(loaded.items.map(toTrack));
        setTotal(loaded.total);
      },
    )
      .then((page) => {
        if (!live || page === null) return;
        setTracks(page.items.map(toTrack));
        setTotal(page.total);
      })
      .catch((e: unknown) => {
        if (!live) return;
        setTracks([]);
        setTotal(0);
        setError(String(e));
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [baseUrl, search]);

  // プレイリストの一覧を読む（接続先が変わったとき）
  useEffect(() => {
    if (!baseUrl) return;
    let live = true;
    listPlaylists(baseUrl)
      .then((items) => {
        if (live) setPlaylists(items);
      })
      .catch((e: unknown) => {
        if (live) setError(`プレイリストを読めませんでした：${String(e)}`);
      });
    return () => {
      live = false;
    };
  }, [baseUrl]);

  // 音量は音声要素に反映する
  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = volume;
  }, [volume]);

  // 表示する曲：プレイリストを選んでいれば、その並び順。それ以外は読み込んだ曲
  const playlistId = source.startsWith("pl:") ? source.slice(3) : null;
  const visible: Track[] =
    playlistId === null
      ? tracks
      : playlistTracks(tracks, playlists.find((p) => p.id === playlistId)?.track_ids ?? []);

  const current: Track | null = tracks.find((t) => t.id === playingId) ?? null;
  const progress = current && current.durationSec > 0 ? elapsed / current.durationSec : 0;

  // 指定の曲の音声を読み込んで再生する
  function loadAndPlay(id: string) {
    const audio = audioRef.current;
    if (!audio) return;
    setPlayingId(id);
    setElapsed(0);
    audio.src = audioUrl(baseUrl, id);
    audio.play().catch(() => {
      setIsPlaying(false);
      setError("再生できませんでした。接続先と曲の状態を確かめてください。");
    });
  }

  // 再生ボタン：曲が選ばれていなければ一覧の先頭から。再生中なら止める／再開する
  function togglePlay() {
    const audio = audioRef.current;
    if (!audio) return;
    if (playingId === null) {
      const first = visible[0];
      if (first) loadAndPlay(first.id);
      return;
    }
    if (audio.paused) {
      audio.play().catch(() => setError("再生できませんでした。"));
    } else {
      audio.pause();
    }
  }

  // 次の曲・前の曲（表示中の一覧の中で移動する）
  function step(dir: 1 | -1) {
    const i = visible.findIndex((t) => t.id === playingId);
    const target = dir === 1 ? nextIndex(i, visible.length) : prevIndex(i, visible.length);
    if (target === null) return;
    loadAndPlay(visible[target].id);
  }

  // 再生位置のバーをクリックしたら、そこへ飛ぶ
  function seek(ratio: number) {
    const audio = audioRef.current;
    if (!audio || !current) return;
    const at = Math.max(0, Math.min(current.durationSec, ratio * current.durationSec));
    audio.currentTime = at;
    setElapsed(at);
  }

  // 曲の終わり：一覧の次の曲へ。最後の曲なら止まる
  function onEnded() {
    const i = visible.findIndex((t) => t.id === playingId);
    const next = nextIndex(i, visible.length);
    if (next === null) {
      setIsPlaying(false);
      setElapsed(0);
    } else {
      loadAndPlay(visible[next].id);
    }
  }

  return (
    <div className="lib">
      {/* ===== 左：サイドバー ===== */}
      <aside className="lib-side" aria-label="ライブラリの選択">
        <div className="lib-side-head">ライブラリ</div>
        {SOURCES.map((s) => (
          <button
            key={s.key}
            className={source === s.key ? "lib-src on" : "lib-src"}
            onClick={() => setSource(s.key)}
          >
            {s.label}
          </button>
        ))}
        {playlists.length > 0 && <div className="lib-side-head">プレイリスト</div>}
        {playlists.map((p) => {
          const key: SourceKey = `pl:${p.id}`;
          return (
            <button key={p.id} className={source === key ? "lib-src on" : "lib-src"} onClick={() => setSource(key)}>
              {p.name}
            </button>
          );
        })}
      </aside>

      <section className="lib-main">
        {/* 音声の再生は、この要素が受け持つ（画面には出さない） */}
        <audio
          ref={audioRef}
          preload="none"
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
          onEnded={onEnded}
          onTimeUpdate={(e) => setElapsed(e.currentTarget.currentTime)}
          onError={() => {
            setIsPlaying(false);
            setError("音声を読み込めませんでした（Qi Drive 上のファイルが移動・削除された可能性があります）。");
          }}
        />

        {/* ===== 上：再生コントロールと今の曲 ===== */}
        <div className="lib-transport">
          <div className="lib-btns">
            <button className="lib-btn" onClick={() => step(-1)} aria-label="前の曲" title="前の曲">
              ⏮
            </button>
            <button className="lib-btn big" onClick={togglePlay} aria-label={isPlaying ? "一時停止" : "再生"} title={isPlaying ? "一時停止" : "再生"}>
              {isPlaying ? "❚❚" : "▶"}
            </button>
            <button className="lib-btn" onClick={() => step(1)} aria-label="次の曲" title="次の曲">
              ⏭
            </button>
          </div>

          <div className="lib-now">
            <div className="lib-now-title">{current ? current.title : "再生していません"}</div>
            <div
              className="lib-bar"
              role="slider"
              aria-label="再生位置"
              aria-valuemin={0}
              aria-valuemax={current?.durationSec ?? 0}
              aria-valuenow={Math.floor(elapsed)}
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                seek((e.clientX - r.left) / r.width);
              }}
            >
              <div className="lib-bar-fill" style={{ width: `${progress * 100}%` }} />
            </div>
            <div className="lib-now-sub">
              {current ? `${current.artist} — ${current.album}` : "曲をダブルクリックして再生"}
            </div>
          </div>

          <div className="lib-time">
            {current ? `${formatTime(elapsed)} / ${formatTime(current.durationSec)}` : "0:00"}
          </div>

          <label className="lib-vol">
            <span aria-hidden="true">🔈</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={volume}
              onChange={(e) => setVolume(Number(e.target.value))}
              aria-label="音量"
            />
          </label>

          <input
            className="lib-search"
            placeholder="検索"
            aria-label="曲を検索"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        {error && <p className="lib-error" role="alert">{error}</p>}

        {/* ===== 下：曲の一覧 ===== */}
        <div className="lib-table-wrap">
          {!baseUrl ? (
            <p className="lib-empty">接続先が未設定です。「Qi Drive」画面で Mujica API の接続先を入力してください。</p>
          ) : (
            <table className="lib-table">
              <thead>
                <tr>
                  <th className="c-num">#</th>
                  <th>曲名</th>
                  <th>アーティスト</th>
                  <th>アルバム</th>
                  <th>ジャンル</th>
                  <th className="c-time">時間</th>
                </tr>
              </thead>
              <tbody>
                {loading && tracks.length === 0 && (
                  <tr>
                    <td colSpan={6} className="lib-empty">読み込み中…</td>
                  </tr>
                )}
                {!loading && visible.length === 0 && (
                  <tr>
                    <td colSpan={6} className="lib-empty">
                      {playlistId !== null
                        ? "このプレイリストに表示できる曲がありません"
                        : search
                          ? "該当する曲がありません"
                          : "ライブラリに曲がありません。Qi Drive から登録してください。"}
                    </td>
                  </tr>
                )}
                {visible.map((t, i) => {
                  const playing = t.id === playingId;
                  return (
                    <tr
                      key={t.id}
                      className={[playing && "playing", selectedId === t.id && "selected"].filter(Boolean).join(" ")}
                      onClick={() => setSelectedId(t.id)}
                      onDoubleClick={() => loadAndPlay(t.id)}
                    >
                      <td className="c-num">{playing ? (isPlaying ? "♪" : "‖") : i + 1}</td>
                      <td className="c-title">{t.title}</td>
                      <td>{t.artist}</td>
                      <td>{t.album}</td>
                      <td>{t.genre}</td>
                      <td className="c-time">{formatTime(t.durationSec)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        <div className="lib-foot">
          {baseUrl &&
            `${visible.length} 曲（ライブラリ全体 ${total} 曲）${loading ? "・読み込み中…" : ""}・音量 ${Math.round(volume * 100)}%`}
        </div>
      </section>
    </div>
  );
}
