// サイドバー（音楽だけを置く）。同期・取り込み・接続などの管理は、設定に集める。
// 上から：ブランド → 参照先（サーバー／この端末）→ ライブラリ → プレイリスト → 設定（左下）。
// 並びの根拠は docs/desktop-ux.md 3 章：
//   ・参照先は、その下のすべての範囲を決めるので一番上（見えないとモードの誤りになる）
//   ・ライブラリは 最近追加 → アーティスト → アルバム → 曲（Apple Music と同じ。大きなまとまりから細かいものへ）
//   ・プレイリストの「＋」は見出しの右（作る操作と、作られたものが並ぶ場所を近くに）
//   ・設定は左下（めったに使わないものは端に）。接続の丸を同じ行に置く（不具合は設定で直すので）
import { useState } from "react";
import type { DragEvent, ReactNode } from "react";
import type { Playlist } from "../qiDrive/client";
import { playlistNameError } from "../screens/libraryData";
import type { NavRoot, SettingsSection, View } from "../screens/nav";
import { useLibrary } from "../screens/library/LibraryContext";
import { isDraggingTracks, readDragTracks } from "../screens/library/dnd";
import { initialOf } from "../screens/library/PageHeader";
import { TrackMenu, type MenuEntry } from "../screens/TrackMenu";
import { ConfirmDialog, PromptDialog } from "../ui/Dialog";
import {
  AlbumIcon,
  ClockIcon,
  LaptopIcon,
  MicIcon,
  NoteIcon,
  PlaylistIcon,
  PlusIcon,
  ServerIcon,
  SettingsIcon,
} from "../icons";

type Health = "checking" | "ok" | "ng";

type Props = {
  root: NavRoot; // 光らせる入口
  rail: boolean; // アイコンだけの表示か
  health: Health; // サーバーにつながるか（接続先が無ければ使わない）
  showCollapse: boolean; // 縮める／広げるボタンを出すか（広い幅だけ）
  lastSettings: SettingsSection; // 前に開いていた設定の項目
  onNavigate: (view: View) => void;
  onExpand: () => void; // アイコンだけの表示から広げる
  onToggleCollapse: () => void;
};

// サーバーの接続先から、表示用にホスト名（とポート）だけを取り出す。読めなければそのまま返す
function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

export function Sidebar({ root, rail, health, showCollapse, lastSettings, onNavigate, onExpand, onToggleCollapse }: Props) {
  const lib = useLibrary();
  const [creating, setCreating] = useState(false); // 新しいプレイリストの名前を入力中か
  const [newName, setNewName] = useState("");
  const [dropTarget, setDropTarget] = useState<string | null>(null); // 曲を落とそうとしているプレイリスト
  const [menu, setMenu] = useState<{ playlist: Playlist; x: number; y: number } | null>(null);
  const [renaming, setRenaming] = useState<Playlist | null>(null);
  const [deleting, setDeleting] = useState<Playlist | null>(null);

  // ===== ライブラリの入口（最近追加はサーバーの曲だけ：端末の曲は追加日を持たない） =====
  const items: { key: Exclude<NavRoot, null | `pl:${string}` | "settings">; label: string; icon: ReactNode }[] = [
    ...(lib.hasRecent ? [{ key: "recent" as const, label: "最近追加した項目", icon: <ClockIcon className="ic" /> }] : []),
    { key: "artists", label: "アーティスト", icon: <MicIcon className="ic" /> },
    { key: "albums", label: "アルバム", icon: <AlbumIcon className="ic" /> },
    { key: "songs", label: "曲", icon: <NoteIcon className="ic" /> },
  ];

  // ===== プレイリストを作る =====
  async function create() {
    const name = newName.trim();
    if (!name) {
      setCreating(false);
      return;
    }
    const created = await lib.createPlaylist(name);
    if (!created) return;
    setNewName("");
    setCreating(false);
    onNavigate({ kind: "playlist", id: created.id }); // 作った直後に、そのプレイリストを開く
  }

  // ===== 曲のドロップ（曲の表の行を、プレイリストへ） =====
  function dragOver(e: DragEvent, p: Playlist) {
    if (!isDraggingTracks(e.dataTransfer)) return;
    e.preventDefault(); // 落としてよい（入ったときにも返す：すばやく落とすと、上を動く出来事が起きないまま離されるため）
    e.dataTransfer.dropEffect = "copy";
    if (dropTarget !== p.id) setDropTarget(p.id);
  }

  function drop(e: DragEvent, p: Playlist) {
    e.preventDefault();
    setDropTarget(null);
    const ids = readDragTracks(e.dataTransfer);
    if (ids.length > 0) void lib.addToPlaylist(p, ids);
  }

  // ===== プレイリストの右クリック：再生・シャッフル・名前を変更・削除（よく使う順。削除は最後に離す） =====
  function playlistMenu(p: Playlist): MenuEntry[] {
    const tracks = p.track_ids.flatMap((id) => {
      const t = lib.byId.get(id);
      return t ? [t] : [];
    });
    const entries: MenuEntry[] = [
      { kind: "item", label: "再生", disabled: tracks.length === 0, onSelect: () => lib.play(tracks) },
      { kind: "item", label: "シャッフル再生", disabled: tracks.length === 0, onSelect: () => lib.shuffle(tracks) },
    ];
    if (lib.canEditPlaylists) {
      entries.push(
        { kind: "divider" },
        { kind: "item", label: "名前を変更…", disabled: lib.busy, onSelect: () => setRenaming(p) },
        { kind: "divider" },
        { kind: "item", label: "プレイリストを削除…", danger: true, disabled: lib.busy, onSelect: () => setDeleting(p) },
      );
    }
    return entries;
  }

  // ===== 左下の接続の状態：説明文は「直すべきとき」だけ出す（正常なときは緑の丸だけ） =====
  const status: { dot: string; text: string | null; label: string } = !lib.baseUrl
    ? { dot: "demo", text: "デモで表示中", label: "接続先が未設定です（デモで表示中）" }
    : health === "ng"
      ? { dot: "ng", text: "サーバーにつながりません", label: `サーバーにつながりません：${hostOf(lib.baseUrl)}` }
      : health === "ok"
        ? { dot: "ok", text: null, label: `接続中：${hostOf(lib.baseUrl)}` }
        : { dot: "checking", text: null, label: `接続を確かめています：${hostOf(lib.baseUrl)}` };

  return (
    <aside className="side" aria-label="サイドバー">
      {/* ===== ブランド（縮めた表示では、押すと広がる） ===== */}
      <div
        className="brand"
        onClick={() => {
          if (rail) onExpand();
        }}
      >
        <span className="mark">
          <svg className="mark-note" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M9 17.5V6l10-2v11.5" />
            <circle cx="6.5" cy="17.5" r="2.5" />
            <circle cx="16.5" cy="15.5" r="2.5" />
          </svg>
          <span className="mark-hint" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
              <path d="M7 6l6 6-6 6M13 6l6 6-6 6" />
            </svg>
          </span>
        </span>
        <span className="wordmark">
          <span className="g">Mujic</span>@ GR
        </span>
        {showCollapse && (
          <button
            type="button"
            className="collapse"
            onClick={(e) => {
              e.stopPropagation();
              onToggleCollapse();
            }}
            aria-label={rail ? "サイドバーを広げる" : "サイドバーを縮める"}
            title={rail ? "サイドバーを広げる" : "サイドバーを縮める"}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
              <path d="M14 6l-6 6 6 6" />
            </svg>
          </button>
        )}
      </div>

      {/* ===== 参照先（サーバー／この端末）：範囲を決めるものなので、一番上（P4） ===== */}
      {rail ? (
        <button
          type="button"
          className="nav source-rail"
          data-label={lib.onServer ? `参照先：${lib.baseUrl ? "サーバー" : "デモ"}（押すと この端末）` : "参照先：この端末（押すと サーバー）"}
          aria-label={lib.onServer ? "参照先：サーバー。この端末に切り替える" : "参照先：この端末。サーバーに切り替える"}
          onClick={() => lib.setMode(lib.onServer ? "device" : "server")}
        >
          {lib.onServer ? <ServerIcon className="ic" /> : <LaptopIcon className="ic" />}
        </button>
      ) : (
        <div className="seg source-seg" role="radiogroup" aria-label="ライブラリの参照先">
          <button type="button" role="radio" aria-checked={lib.onServer} className={lib.onServer ? "on" : ""} onClick={() => lib.setMode("server")}>
            <ServerIcon />
            {lib.baseUrl ? "サーバー" : "デモ"}
          </button>
          <button type="button" role="radio" aria-checked={!lib.onServer} className={!lib.onServer ? "on" : ""} onClick={() => lib.setMode("device")}>
            <LaptopIcon />
            この端末
          </button>
        </div>
      )}

      {/* ===== ライブラリ（固定。プレイリストが増えても画面の外に出ない） ===== */}
      <nav className="side-group" aria-label="ライブラリ">
        <div className="side-label">ライブラリ</div>
        {items.map((item) => (
          <button
            type="button"
            key={item.key}
            className={root === item.key ? "nav active" : "nav"}
            data-label={item.label}
            aria-current={root === item.key ? "page" : undefined}
            onClick={() => onNavigate({ kind: item.key })}
          >
            {item.icon}
            <span className="lbl">{item.label}</span>
          </button>
        ))}
      </nav>

      {/* ===== プレイリスト（ここだけスクロール） ===== */}
      <div className="side-label side-label-row">
        <span>プレイリスト</span>
        <button
          type="button"
          className="side-add"
          aria-label="新しいプレイリスト"
          title="新しいプレイリスト"
          onClick={() => {
            setCreating(true);
            setNewName("");
          }}
        >
          <PlusIcon />
        </button>
      </div>
      <nav className="side-scroll" aria-label="プレイリスト">
        {creating && !rail && (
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
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  setCreating(false);
                }
              }}
              onBlur={() => {
                if (!newName.trim()) setCreating(false);
              }}
            />
            {newName.trim() && playlistNameError(newName) && <p className="side-new-error">{playlistNameError(newName)}</p>}
          </form>
        )}
        {lib.playlists.map((p) => {
          const key = `pl:${p.id}` as const;
          return (
            <button
              type="button"
              key={p.id}
              className={["nav pl", root === key && "active", dropTarget === p.id && "drop-target"].filter(Boolean).join(" ")}
              data-label={p.name}
              aria-current={root === key ? "page" : undefined}
              onClick={() => onNavigate({ kind: "playlist", id: p.id })}
              onContextMenu={(e) => {
                e.preventDefault();
                setMenu({ playlist: p, x: e.clientX, y: e.clientY });
              }}
              onDragEnter={(e) => dragOver(e, p)}
              onDragOver={(e) => dragOver(e, p)}
              onDragLeave={() => setDropTarget((t) => (t === p.id ? null : t))}
              onDrop={(e) => drop(e, p)}
            >
              {rail ? (
                <span className="pl-letter" aria-hidden="true">
                  {initialOf(p.name)}
                </span>
              ) : (
                <PlaylistIcon className="ic" />
              )}
              <span className="lbl">{p.name}</span>
            </button>
          );
        })}
        {lib.playlists.length === 0 && !creating && !rail && (
          <p className="side-empty">
            まだありません。「＋」で作ると、ここに並びます。曲をここへドラッグして追加できます。
          </p>
        )}
      </nav>

      {/* ===== 設定（左下）と接続の状態 ===== */}
      <button
        type="button"
        className={root === "settings" ? "nav side-settings active" : "nav side-settings"}
        data-label={`設定 ・ ${status.label}`}
        aria-current={root === "settings" ? "page" : undefined}
        title={status.label}
        // 接続に直すべきことがあれば「接続」を、なければ前に開いていた設定の項目を開く
        onClick={() => onNavigate({ kind: "settings", section: status.text ? "connection" : lastSettings })}
      >
        <span className="side-settings-icon">
          <SettingsIcon className="ic" />
          <span className={`conn-dot ${status.dot}`} aria-hidden="true" />
        </span>
        <span className="lbl side-settings-text">
          <span>設定</span>
          {status.text && <span className={`side-settings-status ${status.dot}`}>{status.text}</span>}
        </span>
      </button>

      {menu && <TrackMenu x={menu.x} y={menu.y} entries={playlistMenu(menu.playlist)} onClose={() => setMenu(null)} />}
      {renaming && (
        <PromptDialog
          title="プレイリストの名前を変更"
          label="新しい名前"
          initialValue={renaming.name}
          confirmLabel="変更"
          validate={playlistNameError}
          busy={lib.busy}
          onCancel={() => setRenaming(null)}
          onSubmit={(name) => {
            const target = renaming;
            setRenaming(null);
            if (name !== target.name) void lib.renamePlaylist(target, name);
          }}
        />
      )}
      {deleting && (
        <ConfirmDialog
          title="プレイリストを削除しますか？"
          danger
          confirmLabel="削除"
          busy={lib.busy}
          body={<>「{deleting.name}」を削除します。入っている曲は、ライブラリにそのまま残ります。</>}
          onCancel={() => setDeleting(null)}
          onConfirm={async () => {
            const target = deleting;
            setDeleting(null);
            if ((await lib.deletePlaylist(target)) && root === `pl:${target.id}`) onNavigate({ kind: "songs" });
          }}
        />
      )}
    </aside>
  );
}
