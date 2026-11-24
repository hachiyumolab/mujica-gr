// ライブラリ画面（ポンチ絵版）。
// iTunes 風の「サイドバー／再生コントロール／曲の一覧」の配置を、架空のデータで試す。
// Qi Drive や Mujica API にはまだ繋がっていない。データは下の MOCK_TRACKS だけ。
import { useEffect, useMemo, useState } from "react";
import "./Library.css";
import { MOCK_TRACKS, PLAYLISTS, type Track } from "./libraryData";
import { nextIndex, prevIndex, formatTime } from "./playback";

// サイドバーの項目。key が一覧の絞り込み条件になる。
type SourceKey = "songs" | "albums" | "artists" | `pl:${string}`;

const SOURCES: { key: SourceKey; label: string }[] = [
  { key: "songs", label: "曲" },
  { key: "albums", label: "アルバム" },
  { key: "artists", label: "アーティスト" },
];

export function Library() {
  const [source, setSource] = useState<SourceKey>("songs"); // 左の選択
  const [query, setQuery] = useState(""); // 検索語
  const [selectedId, setSelectedId] = useState<number | null>(null); // 選択中の行
  const [playingId, setPlayingId] = useState<number | null>(null); // 再生中の曲
  const [isPlaying, setIsPlaying] = useState(false); // 再生中か一時停止か
  const [elapsed, setElapsed] = useState(0); // 再生位置（秒）
  const [volume, setVolume] = useState(0.7); // 音量（見た目だけ）

  // 左の選択に応じて表示する曲を決める
  const visible = useMemo(() => {
    let list = MOCK_TRACKS;
    if (source.startsWith("pl:")) {
      const plId = source.slice(3);
      const ids = PLAYLISTS.find((p) => p.id === plId)?.trackIds ?? [];
      list = list.filter((t) => ids.includes(t.id));
    }
    const q = query.trim().toLowerCase();
    if (q) {
      list = list.filter((t) =>
        [t.title, t.artist, t.album].some((s) => s.toLowerCase().includes(q)),
      );
    }
    return list;
  }, [source, query]);

  // 今かかっている曲（無ければ null）
  const current: Track | null = MOCK_TRACKS.find((t) => t.id === playingId) ?? null;

  // 再生中は 0.5 秒ごとに位置を進める（曲が変わったら作り直す）
  useEffect(() => {
    if (!isPlaying || playingId === null) return;
    const timer = window.setInterval(() => setElapsed((sec) => sec + 0.5), 500);
    return () => window.clearInterval(timer);
  }, [isPlaying, playingId]);

  // 曲の終わりを検知したら、表示中の一覧の次の曲へ。最後の曲なら止まる
  useEffect(() => {
    if (!isPlaying || !current || elapsed < current.durationSec) return;
    const i = visible.findIndex((t) => t.id === current.id);
    const next = nextIndex(i, visible.length);
    if (next === null) {
      setIsPlaying(false);
      setElapsed(0);
    } else {
      setPlayingId(visible[next].id);
      setElapsed(0);
    }
  }, [elapsed, isPlaying, current, visible]);

  // 曲を指定して再生を始める
  const playTrack = (id: number) => {
    setPlayingId(id);
    setElapsed(0);
    setIsPlaying(true);
  };

  // 再生ボタン：何も選ばれていなければ一覧の先頭から
  const togglePlay = () => {
    if (!current) {
      const first = visible[0] ?? MOCK_TRACKS[0];
      if (first) playTrack(first.id);
      return;
    }
    setIsPlaying((v) => !v);
  };

  // 次の曲・前の曲（一覧の中で移動する）
  const step = (dir: 1 | -1) => {
    const i = visible.findIndex((t) => t.id === playingId);
    const target = dir === 1 ? nextIndex(i, visible.length) : prevIndex(i, visible.length);
    if (target === null) return;
    playTrack(visible[target].id);
  };

  // 再生位置のバーをクリックしたら、そこへ飛ぶ
  const seek = (ratio: number) => {
    if (!current) return;
    setElapsed(Math.max(0, Math.min(current.durationSec, ratio * current.durationSec)));
  };

  const progress = current ? elapsed / current.durationSec : 0;

  return (
    <div className="lib">
      {/* ===== 左：サイドバー（ライブラリ・プレイリスト） ===== */}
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
        <div className="lib-side-head">プレイリスト</div>
        {PLAYLISTS.map((p) => {
          const key: SourceKey = `pl:${p.id}`;
          return (
            <button
              key={p.id}
              className={source === key ? "lib-src on" : "lib-src"}
              onClick={() => setSource(key)}
            >
              {p.name}
            </button>
          );
        })}
      </aside>

      <section className="lib-main">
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

        {/* ===== 下：曲の一覧 ===== */}
        <div className="lib-table-wrap">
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
              {visible.length === 0 && (
                <tr>
                  <td colSpan={6} className="lib-empty">該当する曲がありません</td>
                </tr>
              )}
              {visible.map((t, i) => {
                const playing = t.id === playingId;
                return (
                  <tr
                    key={t.id}
                    className={[playing && "playing", selectedId === t.id && "selected"].filter(Boolean).join(" ")}
                    onClick={() => setSelectedId(t.id)}
                    onDoubleClick={() => playTrack(t.id)}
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
        </div>

        <div className="lib-foot">
          {visible.length} 曲 ・ 音量 {Math.round(volume * 100)}%
        </div>
      </section>
    </div>
  );
}
