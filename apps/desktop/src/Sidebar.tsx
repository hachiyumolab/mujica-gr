// サイドバー。音楽アプリとして「聴くもの」だけを並べる。
//   上：参照先（サーバー／この端末）
//   ホーム：開いてすぐ聴き始められる入口
//   ライブラリ：曲・アルバム・アーティスト・ジャンル
//   プレイリスト：一覧と「＋」（曲・アルバム・アーティストのジャケット・ほかのプレイリストをドラッグして落とすと追加できる）
//   下：取り込み中の進み具合（あるときだけ）と設定
// 接続先・取り込み状況・Qi Drive などの管理は、すべて設定の中に置く。
import { useEffect, useState } from "react";
import type { DragEvent, ReactNode } from "react";
import { useLibrary, readTrackDrag, startTrackDrag, TRACKS_MIME, type View } from "./library/LibraryContext";
import type { ImportJob } from "./qiDrive/client";
import { jobTarget, progressRatio, progressText } from "./screens/jobs";
import { appendTrackIds, playlistNameError, uniquePlaylistName } from "./screens/libraryData";
import { AlbumIcon, ArtistIcon, GearIcon, GenreIcon, HomeIcon, ImportIcon, NoteIcon, PlaylistIcon, PlusIcon } from "./icons";

// ライブラリの項目。「広い（人・まとまり）→ 狭い（1 曲）」の順に並べる（Apple Music のモバイルと同じ向き）。
// アーティスト → アルバムは掘り下げる向き、ジャンルは別の切り口、いちばん細かい「曲」は最後
const LIBRARY: { view: View; label: string; icon: ReactNode }[] = [
  { view: "artists", label: "アーティスト", icon: <ArtistIcon className="ic" /> },
  { view: "albums", label: "アルバム", icon: <AlbumIcon className="ic" /> },
  { view: "genres", label: "ジャンル", icon: <GenreIcon className="ic" /> },
  { view: "songs", label: "曲", icon: <NoteIcon className="ic" /> },
];

type Props = {
  screen: View | "settings"; // 表示中の画面
  onView: (view: View) => void;
  onSettings: () => void;
  onImportJobs: () => void; // 取り込みの進み具合から「取り込み状況を開く」
  hasServer: boolean; // 接続先があるか（無ければデモ）
  serverDown: boolean; // 接続先につながらないか
  importing: ImportJob[]; // 作業中の取り込み
  notify: (text: string) => void; // 操作の結果を知らせる
  brand: ReactNode; // 上端のロゴと開閉ボタン（App が持つ）
};

export function Sidebar({ screen, onView, onSettings, onImportJobs, hasServer, serverDown, importing, notify, brand }: Props) {
  const { mode, setMode, api, playlists, setPlaylists, createPlaylist, addToPlaylist } = useLibrary();
  const [creating, setCreating] = useState(false); // 新しいプレイリストの名前を入力中か
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  const [dropOn, setDropOn] = useState<string | null>(null); // 曲を落とそうとしているプレイリスト
  const [dragFrom, setDragFrom] = useState<string | null>(null); // いまつかんでいるプレイリスト（自分自身には落とせない）
  const [popOpen, setPopOpen] = useState(false); // 取り込みの進み具合の小さな窓
  const [dragging, setDragging] = useState(false); // 曲（アルバムなども含む）をつかんで運んでいる最中か
  const [dropNew, setDropNew] = useState(false); // 何も無いところ（新しいプレイリストの場所）の上に運んでいるか

  // 曲を運び始めたら「ここに落とすと新しいプレイリスト」の場所を出し、終わったら消す
  useEffect(() => {
    const start = (e: globalThis.DragEvent) => {
      if (e.dataTransfer?.types.includes(TRACKS_MIME)) setDragging(true);
    };
    const end = () => {
      setDragging(false);
      setDropNew(false);
      setDropOn(null); // どの落とし先の強調も、ドラッグが終わったら必ず消す
    };
    window.addEventListener("dragstart", start);
    window.addEventListener("dragend", end);
    window.addEventListener("drop", end);
    return () => {
      window.removeEventListener("dragstart", start);
      window.removeEventListener("dragend", end);
      window.removeEventListener("drop", end);
    };
  }, []);

  // 新しいプレイリストを作って、そのプレイリストを開く
  async function create() {
    const problem = playlistNameError(newName);
    if (problem || busy) {
      if (problem && newName.trim()) notify(problem);
      return;
    }
    setBusy(true);
    try {
      const created = await createPlaylist(newName.trim());
      setNewName("");
      setCreating(false);
      onView(`pl:${created.id}`);
      notify(`プレイリスト「${created.name}」を作りました`);
    } catch (e) {
      notify(`作成できませんでした：${String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  // 曲の行をプレイリストの上へ運んでいるとき。入ったときにも「落としてよい」と返す
  // （すばやく落とすと、上を動く出来事が起きないまま離されるため）
  function dragOver(e: DragEvent, id: string) {
    if (!e.dataTransfer.types.includes(TRACKS_MIME) || id === dragFrom) return;
    e.preventDefault();
    e.stopPropagation(); // プレイリストの上では、「新しいプレイリストの場所」には反応させない
    e.dataTransfer.dropEffect = "copy";
    setDropNew(false);
    if (dropOn !== id) setDropOn(id);
  }

  // 何も無いところ（プレイリストの欄のあいている場所）に運んでいるとき
  function dragOverNew(e: DragEvent) {
    if (!e.dataTransfer.types.includes(TRACKS_MIME)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    setDropNew(true);
  }

  // 何も無いところに落としたら、新しいプレイリストを作って、その曲を入れる（名前は、落としたものの名前から）
  async function dropToNew(e: DragEvent) {
    e.preventDefault();
    setDropNew(false);
    setDragging(false);
    const dragged = readTrackDrag(e);
    if (!dragged) return;
    const ids = appendTrackIds([], dragged.ids) ?? []; // 同じ曲が重なっていたら 1 つにする
    if (ids.length === 0) return;
    try {
      const name = uniquePlaylistName(dragged.label, playlists.map((p) => p.name));
      const created = await createPlaylist(name);
      const filled = await api.setPlaylistTracks(created.id, ids);
      setPlaylists((ps) => ps.map((p) => (p.id === filled.id ? filled : p)));
      notify(`プレイリスト「${filled.name}」を作って、${ids.length} 曲を入れました`);
    } catch (err) {
      notify(`プレイリストを作れませんでした：${String(err)}`);
    }
  }

  async function drop(e: DragEvent, id: string) {
    e.preventDefault();
    e.stopPropagation(); // 新しいプレイリストを作る側の落とし先には届けない
    setDropOn(null);
    if (id === dragFrom) return;
    let ids: string[] = [];
    try {
      ids = JSON.parse(e.dataTransfer.getData(TRACKS_MIME));
    } catch {
      return;
    }
    if (!Array.isArray(ids) || ids.length === 0) return;
    try {
      notify(await addToPlaylist(id, ids));
    } catch (err) {
      notify(`追加できませんでした：${String(err)}`);
    }
  }

  // 作業中の取り込み全体の進み具合（件数の合計で出す）
  const done = importing.reduce((n, j) => n + j.processed, 0);
  const all = importing.reduce((n, j) => n + j.total, 0);

  return (
    <aside className="side">
      {brand}

      {/* 参照先の切り替え（プレイリストも参照先ごとに別物） */}
      <div className="side-mode seg" role="tablist" aria-label="参照先">
        <button type="button" role="tab" aria-selected={mode === "server"} className={mode === "server" ? "on" : ""} onClick={() => setMode("server")}>
          {hasServer ? "サーバー" : "デモ"}
        </button>
        <button type="button" role="tab" aria-selected={mode === "device"} className={mode === "device" ? "on" : ""} onClick={() => setMode("device")}>
          この端末
        </button>
      </div>

      <nav className="navscroll" aria-label="ライブラリ">
        {/* ホーム：開いてすぐ聴き始められる入口（ライブラリの外、いちばん上） */}
        <button
          type="button"
          className={screen === "home" ? "nav active" : "nav"}
          data-label="ホーム"
          aria-current={screen === "home" ? "page" : undefined}
          onClick={() => onView("home")}
        >
          <HomeIcon className="ic" />
          <span className="lbl">ホーム</span>
        </button>

        <div className="side-head">ライブラリ</div>
        {LIBRARY.map((item) => (
          <button
            type="button"
            key={item.view}
            className={screen === item.view ? "nav active" : "nav"}
            data-label={item.label}
            aria-current={screen === item.view ? "page" : undefined}
            onClick={() => onView(item.view)}
          >
            {item.icon}
            <span className="lbl">{item.label}</span>
          </button>
        ))}

        {/* プレイリストの欄。プレイリストの上に落とすと追加、あいている場所に落とすと、新しいプレイリストを作って入れる */}
        <div
          className={dropNew ? "side-pl drop-new" : "side-pl"}
          onDragEnter={dragOverNew}
          onDragOver={dragOverNew}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropNew(false);
          }}
          onDrop={(e) => void dropToNew(e)}
        >
          <div className="side-head side-head-row">
            <span>プレイリスト</span>
            <button type="button" className="side-add" onClick={() => setCreating(true)} aria-label="新しいプレイリスト" title="新しいプレイリスト">
              <PlusIcon />
            </button>
          </div>
          {playlists.map((p) => {
            const view: View = `pl:${p.id}`;
            return (
              <button
                type="button"
                key={p.id}
                className={["nav", "nav-pl", screen === view && "active", dropOn === p.id && "drop-target"].filter(Boolean).join(" ")}
                data-label={p.name}
                aria-current={screen === view ? "page" : undefined}
                onClick={() => onView(view)}
                // プレイリストをつかんで別のプレイリストに落とすと、その曲をすべて追加する
                draggable={p.track_ids.length > 0}
                onDragStart={(e) => {
                  setDragFrom(p.id);
                  startTrackDrag(e, p.track_ids, `${p.name}（コピー）`);
                }}
                onDragEnd={() => setDragFrom(null)}
                onDragEnter={(e) => dragOver(e, p.id)}
                onDragOver={(e) => dragOver(e, p.id)}
                onDragLeave={() => setDropOn((cur) => (cur === p.id ? null : cur))}
                onDrop={(e) => void drop(e, p.id)}
                title={`${p.name}（${p.track_ids.length} 曲）`}
              >
                <PlaylistIcon className="ic" />
                <span className="lbl">{p.name}</span>
              </button>
            );
          })}
          {creating ? (
            <form
              className="side-new"
              onSubmit={(e) => {
                e.preventDefault();
                void create();
              }}
            >
              <input
                autoFocus
                placeholder="プレイリストの名前"
                aria-label="新しいプレイリストの名前"
                maxLength={200}
                value={newName}
                disabled={busy}
                onChange={(e) => setNewName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    setCreating(false);
                    setNewName("");
                  }
                }}
                onBlur={() => {
                  if (!newName.trim()) setCreating(false);
                }}
              />
            </form>
          ) : (
            playlists.length === 0 && (
              <button type="button" className="side-empty" onClick={() => setCreating(true)}>
                ＋ プレイリストを作る
              </button>
            )
          )}
          {dragging && (
            <div className="side-newdrop" aria-hidden="true">
              <PlusIcon className="ic" />
              <span className="lbl">ここに落として、新しいプレイリストを作る</span>
            </div>
          )}
        </div>
      </nav>

      {/* 取り込み中の進み具合（あるときだけ）。押すと小さな窓で詳しく見せる */}
      {importing.length > 0 && (
        <div className="side-import">
          <button
            type="button"
            className="imp-pill"
            data-label={`取り込み中 ${done} / ${all} 件`}
            aria-expanded={popOpen}
            onClick={() => setPopOpen((v) => !v)}
          >
            <ImportIcon className="ic imp-ic" />
            <span className="lbl imp-text">
              <span>取り込み中</span>
              <span className="imp-count">
                {done} / {all} 件
              </span>
            </span>
            <span className="imp-bar lbl" aria-hidden="true">
              <span style={{ width: `${all > 0 ? (done / all) * 100 : 0}%` }} />
            </span>
          </button>
          {popOpen && (
            <div className="imp-pop" role="dialog" aria-label="取り込みの進み具合">
              {importing.map((j) => (
                <div key={j.id} className="imp-job">
                  <div className="imp-job-name">{jobTarget(j.source_path)}</div>
                  <div className="imp-bar" aria-hidden="true">
                    <span style={{ width: `${progressRatio(j) * 100}%` }} />
                  </div>
                  <div className="imp-job-meta">{j.total > 0 ? progressText(j) : "件数を数えています…"}</div>
                </div>
              ))}
              <button
                type="button"
                className="link"
                onClick={() => {
                  setPopOpen(false);
                  onImportJobs();
                }}
              >
                取り込み状況を開く
              </button>
            </div>
          )}
        </div>
      )}

      {/* 設定（接続先・曲の追加・取り込み状況・表示）。つながらないときは赤い点 */}
      <button
        type="button"
        className={screen === "settings" ? "nav nav-settings active" : "nav nav-settings"}
        data-label={serverDown ? "設定（サーバーにつながりません）" : "設定"}
        aria-current={screen === "settings" ? "page" : undefined}
        onClick={onSettings}
      >
        <span className="nav-ic-wrap">
          <GearIcon className="ic" />
          {serverDown && <span className="nav-alert" aria-label="サーバーにつながりません" />}
        </span>
        <span className="lbl">設定</span>
      </button>
    </aside>
  );
}
