// 曲の表。全画面で同じ部品を使う（曲・アルバム・アーティスト・プレイリスト・検索）。同じものは同じ動き（P7）。
// ・行のクリックで、その曲から表の順に再生する（要件 5 章）。⌘／Ctrl クリックで 1 曲ずつ、Shift クリックで範囲を選ぶ
// ・アーティスト名・アルバム名を押すと、その画面へ移る（曲 → アルバム → アーティストとたどれる）
// ・曲ごとの操作は行の「…」にまとめる（右クリック・Shift+F10 でも開く）
// ・キーボード：↑↓ で行を移る、Enter で再生、⌘A ですべて選ぶ、Esc で選択を外す
// ・行をサイドバーのプレイリストへドラッグすると追加。プレイリストの画面では、行の間へドラッグして並べ替える
// ・数千曲でも重くならないよう、300 行ずつ描く（下端が近づいたら続きを描く）
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DragEvent, KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent } from "react";
import type { Playlist } from "../../qiDrive/client";
import {
  albumKeyOfTrack,
  moveTrackId,
  moveTrackIdTo,
  playlistNameError,
  rangeIds,
  type Sort,
  type SortKey,
  type Track,
} from "../libraryData";
import { formatTime } from "../playback";
import { usePlayer } from "../../player/PlayerContext";
import { TrackMenu, type MenuEntry } from "../TrackMenu";
import { TrackInfo } from "../TrackInfo";
import { ConfirmDialog, PromptDialog } from "../../ui/Dialog";
import { useNav } from "../../shell/NavContext";
import { useLibrary } from "./LibraryContext";
import { RelinkDialog } from "./RelinkDialog";
import { setDragTracks } from "./dnd";
import { ChevronRightIcon, DownloadedIcon, EqIcon, MoreIcon, NoteIcon, PlayIcon, PlusIcon, WarningIcon } from "../../icons";

const ROW_STEP = 300; // 一度に描く行数
// 画面ごとに描いていた行数（戻ったときに、前と同じ位置までスクロールできるように）
const savedRows = new Map<string, number>();

type Props = {
  tracks: Track[]; // 表に出す曲（この順に並べ、この順に再生する）
  label: string; // 表の名前（読み上げ用）
  stateKey: string; // 描いた行数を覚えておく印（画面の履歴の印など）
  playlist?: Playlist | null; // プレイリストの画面のとき（並べ替え・外す）
  sort?: Sort; // 並べ替えできる表（曲の画面）のときの今の並び
  onSort?: (key: SortKey) => void;
  numbering?: "index" | "track"; // 番号の列：並び順か、曲番号（アルバムの画面）
  showArt?: boolean; // 曲名の左に小さなジャケットを出すか
  showArtist?: boolean;
  showAlbum?: boolean;
  showGenre?: boolean;
  discHeadings?: boolean; // ディスクが変わるところに「ディスク 2」などの見出しを入れる（アルバムの画面）
  currentAlbumKey?: string; // 今いるアルバム（メニューの「アルバムへ移動」を出さない）
  currentArtist?: string; // 今いるアーティスト（メニューの「アーティストへ移動」を出さない）
  reveal?: { id: string; n: number } | null; // この曲の行まで動かして、少し光らせる
};

export function TrackTable({
  tracks,
  label,
  stateKey,
  playlist = null,
  sort,
  onSort,
  numbering = "index",
  showArt = false,
  showArtist = true,
  showAlbum = true,
  showGenre = true,
  discHeadings = false,
  currentAlbumKey,
  currentArtist,
  reveal = null,
}: Props) {
  const lib = useLibrary();
  const player = usePlayer();
  const nav = useNav();
  const [rowLimit, setRowLimit] = useState(() => savedRows.get(stateKey) ?? ROW_STEP);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const anchorRef = useRef<string | null>(null); // Shift での範囲選択の起点
  const [focusIndex, setFocusIndex] = useState(0); // Tab で入ったときにフォーカスする行
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [picker, setPicker] = useState<{ x: number; y: number } | null>(null); // 選んだ曲を足すプレイリストの選択肢
  const [info, setInfo] = useState<Track | null>(null);
  const [relink, setRelink] = useState<Track | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<Track | null>(null);
  const [newPlaylistFor, setNewPlaylistFor] = useState<string[] | null>(null); // 新しいプレイリストに入れる曲
  const [dragIds, setDragIds] = useState<string[]>([]); // ドラッグしている曲
  const [dropAt, setDropAt] = useState<{ id: string; after: boolean } | null>(null); // 並べ替えで落とす先
  const [flashId, setFlashId] = useState<string | null>(null);
  const tableRef = useRef<HTMLTableElement>(null);
  const moreRef = useRef<HTMLTableRowElement>(null);
  const pendingReveal = useRef<string | null>(null);

  const ids = useMemo(() => tracks.map((t) => t.id), [tracks]);
  const selectedIds = useMemo(() => ids.filter((id) => selected.has(id)), [ids, selected]);
  const shown = tracks.slice(0, rowLimit);
  const colCount = 4 + (showArtist ? 1 : 0) + (showAlbum ? 1 : 0) + (showGenre ? 1 : 0);

  // 描いた行数を覚えておく（戻ったときに同じ位置まで描けるように）
  useEffect(() => {
    savedRows.set(stateKey, rowLimit);
  }, [stateKey, rowLimit]);

  // 表から消えた曲（ライブラリから外したなど）は、選択からも外す
  useEffect(() => {
    setSelected((cur) => {
      if (cur.size === 0) return cur;
      const have = new Set(ids);
      const keep = new Set([...cur].filter((id) => have.has(id)));
      return keep.size === cur.size ? cur : keep;
    });
  }, [ids]);

  // 表の下端の目印が見えてきたら（少し手前から）、続きの行を描く
  useEffect(() => {
    const target = moreRef.current;
    if (!target) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setRowLimit((n) => n + ROW_STEP);
      },
      { root: target.closest(".content"), rootMargin: "800px 0px" },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [rowLimit, tracks.length]);

  // ===== 曲の行まで動かして光らせる（プレーヤーの曲名を押したとき） =====
  const scrollToRow = useCallback((id: string) => {
    const row = tableRef.current?.querySelector<HTMLElement>(`tr[data-id="${CSS.escape(id)}"]`);
    if (!row) return false;
    // 近ければなめらかに、遠ければ一気に動かす（長い距離のなめらかなスクロールは待たされるため）
    const far = Math.abs(row.getBoundingClientRect().top - window.innerHeight / 2) > window.innerHeight * 2;
    row.scrollIntoView({ block: "center", behavior: far ? "auto" : "smooth" });
    setFlashId(id);
    window.setTimeout(() => setFlashId((f) => (f === id ? null : f)), 1600);
    return true;
  }, []);

  useEffect(() => {
    if (reveal) pendingReveal.current = reveal.id;
  }, [reveal]);

  useEffect(() => {
    const id = pendingReveal.current;
    if (id === null) return;
    const at = ids.indexOf(id);
    if (at < 0) return;
    if (at >= rowLimit) {
      setRowLimit(at + ROW_STEP);
      return;
    }
    pendingReveal.current = null;
    window.requestAnimationFrame(() => scrollToRow(id));
  }, [reveal, ids, rowLimit, scrollToRow]);

  // ===== 選択 =====
  const clearSelection = useCallback(() => {
    setSelected(new Set());
    setPicker(null);
  }, []);

  // Esc で選択を外す（メニューや小さな窓が開いていれば、そちらが先に閉じる）
  useEffect(() => {
    if (selected.size === 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // どの部品が先に Esc を受け取るかは登録の順で変わるので、Esc の処理が全部終わってから確かめる
      window.setTimeout(() => {
        if (!e.defaultPrevented) clearSelection();
      }, 0);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected.size, clearSelection]);

  // 行のクリック：⌘ なら選ぶ／外す、Shift なら起点からここまでを選ぶ、何も押していなければ再生する
  function clickRow(e: ReactMouseEvent, id: string, i: number) {
    if (e.metaKey || e.ctrlKey) {
      setSelected((cur) => {
        const next = new Set(cur);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
      anchorRef.current = id;
      return;
    }
    if (e.shiftKey) {
      setSelected(new Set(rangeIds(ids, anchorRef.current ?? id, id)));
      return;
    }
    if (selected.size > 0) clearSelection();
    anchorRef.current = id;
    lib.play(tracks, i);
  }

  // ===== キーボード =====
  function focusRow(i: number) {
    const target = Math.max(0, Math.min(i, tracks.length - 1));
    if (target >= rowLimit) {
      setRowLimit(target + ROW_STEP);
      window.requestAnimationFrame(() => focusRow(target));
      return;
    }
    tableRef.current?.querySelector<HTMLElement>(`tr[data-index="${target}"]`)?.focus();
  }

  function onRowKey(e: ReactKeyboardEvent<HTMLTableRowElement>, track: Track, i: number) {
    const mod = e.metaKey || e.ctrlKey;
    if (e.key === "Enter") {
      e.preventDefault();
      lib.play(tracks, i);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = i + (e.key === "ArrowDown" ? 1 : -1);
      // Shift を押しながらなら、選択を広げる
      if (e.shiftKey) {
        const target = ids[Math.max(0, Math.min(next, ids.length - 1))];
        setSelected(new Set(rangeIds(ids, anchorRef.current ?? track.id, target)));
      }
      focusRow(next);
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      focusRow(e.key === "Home" ? 0 : tracks.length - 1);
    } else if (mod && (e.key === "a" || e.key === "A")) {
      e.preventDefault();
      setSelected(new Set(ids));
    } else if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
      e.preventDefault();
      const r = e.currentTarget.getBoundingClientRect();
      openMenuAt(track.id, r.left + 48, r.bottom);
    }
  }

  // ===== メニュー =====
  function openMenuAt(id: string, x: number, y: number) {
    setPicker(null);
    setMenu({ id, x, y });
  }

  function openMenu(e: ReactMouseEvent, id: string) {
    e.preventDefault();
    e.stopPropagation();
    // 「…」ボタンなら、ボタンの左下に開く。右クリックなら、押した位置に開く
    const button = (e.target as HTMLElement).closest("button");
    if (button) {
      const r = button.getBoundingClientRect();
      openMenuAt(id, r.right - 232, r.bottom + 4);
    } else {
      openMenuAt(id, e.clientX, e.clientY);
    }
  }
  const closeMenu = useCallback(() => setMenu(null), []);

  // 「プレイリストに追加」の中身（新しいプレイリスト → 今あるプレイリスト）。入っている曲だけのプレイリストは押せない
  function playlistEntries(targetIds: string[]): MenuEntry[] {
    const entries: MenuEntry[] = [
      { kind: "item", label: "新しいプレイリスト…", disabled: lib.busy, onSelect: () => setNewPlaylistFor(targetIds) },
    ];
    const others = lib.playlists.filter((p) => p.id !== playlist?.id);
    if (others.length > 0) entries.push({ kind: "divider" });
    for (const p of others) {
      const all = targetIds.every((id) => p.track_ids.includes(id));
      entries.push({
        kind: "item",
        label: all ? `${p.name}（追加済み）` : p.name,
        disabled: lib.busy || all,
        onSelect: () => void lib.addToPlaylist(p, targetIds),
      });
    }
    return entries;
  }

  // 曲のメニューの項目。まとまりの順：再生 → 整理 → 移動と情報 → 手入れ → 外す（docs/desktop-ux.md 5-5）
  // 選んだ曲の上で開いたら、選んだ曲すべてに効く項目だけを出す
  function menuEntries(track: Track): MenuEntry[] {
    const many = selected.has(track.id) && selectedIds.length > 1;
    const targetIds = many ? selectedIds : [track.id];
    const targets = many ? tracks.filter((t) => selected.has(t.id)) : [track];
    const entries: MenuEntry[] = [];
    if (many) entries.push({ kind: "heading", label: `${targetIds.length} 曲を選択中` });

    // 1) 再生
    entries.push(
      { kind: "item", label: "次に再生", onSelect: () => lib.queueNext(targets) },
      { kind: "item", label: "キューの最後に追加", onSelect: () => lib.queueLast(targets) },
      { kind: "divider" },
    );

    // 2) 整理
    if (playlist) {
      if (!many) {
        const i = playlist.track_ids.indexOf(track.id);
        entries.push(
          {
            kind: "item",
            label: "上へ移動",
            disabled: lib.busy || i <= 0,
            onSelect: () => {
              const next = moveTrackId(playlist.track_ids, track.id, -1);
              if (next) void lib.savePlaylistOrder(playlist, next, "並べ替えました");
            },
          },
          {
            kind: "item",
            label: "下へ移動",
            disabled: lib.busy || i < 0 || i >= playlist.track_ids.length - 1,
            onSelect: () => {
              const next = moveTrackId(playlist.track_ids, track.id, 1);
              if (next) void lib.savePlaylistOrder(playlist, next, "並べ替えました");
            },
          },
        );
      }
      entries.push({
        kind: "item",
        label: "このプレイリストから外す",
        disabled: lib.busy,
        onSelect: () => {
          void lib.removeFromPlaylist(playlist, targetIds);
          if (many) clearSelection();
        },
      });
    }
    entries.push({ kind: "submenu", label: "プレイリストに追加", entries: playlistEntries(targetIds) }, { kind: "divider" });

    if (many) return entries;

    // 3) 移動と情報
    const albumKey = albumKeyOfTrack(track);
    if (albumKey !== currentAlbumKey) entries.push({ kind: "item", label: "アルバムへ移動", onSelect: () => nav.openAlbum(albumKey, track.id) });
    if (track.artist !== currentArtist) entries.push({ kind: "item", label: "アーティストへ移動", onSelect: () => nav.openArtist(track.artist) });
    entries.push({ kind: "item", label: "曲の情報", onSelect: () => setInfo(track) }, { kind: "divider" });

    // 4) 手入れ（サーバーの曲だけ。端末のライブラリでは使えない）
    if (!lib.onServer) return entries;
    if (lib.baseUrl) {
      entries.push(
        lib.offline[track.id]
          ? { kind: "item", label: "端末の保存を消す", disabled: lib.busy, onSelect: () => void lib.dropOffline(track.id) }
          : { kind: "item", label: "端末に保存（オフライン用）", disabled: lib.busy, onSelect: () => void lib.saveOffline(track.id) },
      );
    }
    entries.push(
      { kind: "item", label: "タグを読み直す", disabled: lib.busy, onSelect: () => void lib.rescan(track.id) },
      {
        kind: "item",
        label: track.missing ? "移動先を探す（ファイルが見つかりません）" : "移動先を探す",
        disabled: lib.busy,
        onSelect: () => setRelink(track),
      },
      { kind: "divider" },
      // 5) 外す（取り返しがつかないので最後に離して置き、確認の窓を出す）
      { kind: "item", label: "ライブラリから外す…", danger: true, disabled: lib.busy, onSelect: () => setConfirmRemove(track) },
    );
    return entries;
  }

  // ===== ドラッグ =====
  const reorderable = playlist !== null && !lib.busy && sort == null;

  function startDrag(e: DragEvent<HTMLTableRowElement>, track: Track) {
    // 選んだ曲をつかんだら、選んだ曲をまとめて動かす
    const dragging = selected.has(track.id) ? selectedIds : [track.id];
    setDragIds(dragging);
    setDragTracks(e.dataTransfer, dragging, dragging.length === 1 ? track.title : `${dragging.length} 曲`);
  }

  function endDrag() {
    setDragIds([]);
    setDropAt(null);
  }

  // 行の上を動いているあいだ：上半分なら前、下半分なら後ろに落とす（プレイリストの中で、1 曲だけ動かしているとき）
  function dragOverRow(e: DragEvent<HTMLTableRowElement>, id: string) {
    if (!reorderable || dragIds.length !== 1) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const r = e.currentTarget.getBoundingClientRect();
    const after = e.clientY > r.top + r.height / 2;
    if (dropAt?.id !== id || dropAt.after !== after) setDropAt({ id, after });
  }

  function dropOnRow(e: DragEvent<HTMLTableRowElement>) {
    e.preventDefault();
    if (playlist && dragIds.length === 1 && dropAt !== null) {
      const next = moveTrackIdTo(playlist.track_ids, dragIds[0], dropAt.id, dropAt.after);
      if (next !== null) void lib.savePlaylistOrder(playlist, next, "並べ替えました");
    }
    endDrag();
  }

  // ===== 見出しのセル（曲の画面では、押すと並べ替える：昇順 → 降順 → 元の並び） =====
  function headCell(key: SortKey, text: string, className: string) {
    if (!onSort) return <th className={className}>{text}</th>;
    const on = sort?.key === key ? sort.dir : null;
    return (
      <th className={className} aria-sort={on === "asc" ? "ascending" : on === "desc" ? "descending" : "none"}>
        <button type="button" className={on ? "th-sort on" : "th-sort"} onClick={() => onSort(key)}>
          {text}
          {on && <ChevronRightIcon className={on === "asc" ? "sort-ind up" : "sort-ind down"} />}
        </button>
      </th>
    );
  }

  const menuTrack = menu ? (lib.byId.get(menu.id) ?? null) : null;
  const where = !lib.onServer ? "device" : lib.isDemo ? "demo" : "server";

  return (
    <>
      <table ref={tableRef} className="tt" aria-label={label}>
        <thead>
          <tr>
            <th className="c-num">#</th>
            {headCell("title", "曲名", "c-title")}
            {showArtist && headCell("artist", "アーティスト", "c-artist")}
            {showAlbum && headCell("album", "アルバム", "c-album")}
            {showGenre && headCell("genre", "ジャンル", "c-genre")}
            {headCell("time", "時間", "c-time")}
            <th className="c-more">
              <span className="sr-only">操作</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {shown.map((t, i) => {
            const playing = player.current?.id === t.id;
            const disc = t.discNo ?? 1;
            const discStart = discHeadings && (i === 0 || (shown[i - 1].discNo ?? 1) !== disc);
            const art = showArt ? lib.artOf(t.id, t.hasCover) : null;
            return (
              <Fragment key={t.id}>
                {discStart && (
                  <tr className="disc-row" aria-hidden="true">
                    <td colSpan={colCount}>ディスク {disc}</td>
                  </tr>
                )}
                <tr
                  data-id={t.id}
                  data-index={i}
                  tabIndex={i === focusIndex ? 0 : -1}
                  draggable={!lib.busy}
                  className={[
                    playing && "playing",
                    menu?.id === t.id && "menu-open",
                    t.missing && "missing",
                    flashId === t.id && "flash",
                    dragIds.includes(t.id) && "dragging",
                    selected.has(t.id) && "selected",
                    dropAt?.id === t.id && (dropAt.after ? "drop-after" : "drop-before"),
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  onFocus={() => setFocusIndex(i)}
                  onClick={(e) => clickRow(e, t.id, i)}
                  onKeyDown={(e) => onRowKey(e, t, i)}
                  onContextMenu={(e) => openMenu(e, t.id)}
                  onDragStart={(e) => startDrag(e, t)}
                  onDragEnter={(e) => dragOverRow(e, t.id)}
                  onDragOver={(e) => dragOverRow(e, t.id)}
                  onDrop={dropOnRow}
                  onDragEnd={endDrag}
                >
                  <td className="c-num">
                    {playing ? (
                      <EqIcon playing={player.isPlaying} className="tt-eq" />
                    ) : (
                      <span className="num">{numbering === "track" ? (t.trackNo ?? "–") : i + 1}</span>
                    )}
                    <PlayIcon className="row-play" />
                  </td>
                  <td className="c-title">
                    <div className="title-cell">
                      {showArt && (
                        <span className="row-art" aria-hidden="true">
                          {art ? <img src={art} alt="" loading="lazy" /> : <NoteIcon />}
                        </span>
                      )}
                      <div className="title-body">
                        <div className="title-line">
                          <span className="title-text">{t.title}</span>
                          {lib.offline[t.id] && (
                            <span className="badge ok" title="端末に保存済み（オフラインで聴けます）">
                              <DownloadedIcon />
                            </span>
                          )}
                          {t.missing && (
                            <span className="badge warn" title="Qi Drive にファイルが見つかりません（「…」→「移動先を探す」で直せます）">
                              <WarningIcon />
                            </span>
                          )}
                          {lib.unsentIds.has(t.id) && (
                            <span className="tag-unsent" title="サーバーにまだ無い曲です（設定 → この端末と同期 で送れます）">
                              未アップロード
                            </span>
                          )}
                        </div>
                        {/* 狭い幅では、アーティストを曲名の下にまとめて出す */}
                        <div className="title-sub">{t.artist}</div>
                      </div>
                    </div>
                  </td>
                  {showArtist && (
                    <td className="c-artist">
                      {/* 行のクリック（再生）と分けるため、名前の文字だけを押せるようにする */}
                      <button
                        type="button"
                        className="cell-link"
                        tabIndex={-1}
                        title={`アーティスト「${t.artist}」を開く`}
                        onClick={(e) => {
                          e.stopPropagation();
                          nav.openArtist(t.artist);
                        }}
                      >
                        {t.artist}
                      </button>
                    </td>
                  )}
                  {showAlbum && (
                    <td className="c-album">
                      <button
                        type="button"
                        className="cell-link"
                        tabIndex={-1}
                        title={`アルバム「${t.album}」を開く`}
                        onClick={(e) => {
                          e.stopPropagation();
                          nav.openAlbum(albumKeyOfTrack(t), t.id);
                        }}
                      >
                        {t.album}
                      </button>
                    </td>
                  )}
                  {showGenre && <td className="c-genre">{t.genre}</td>}
                  <td className="c-time">{formatTime(t.durationSec)}</td>
                  <td className="c-more">
                    <button
                      type="button"
                      className="row-more"
                      tabIndex={-1}
                      aria-label={`「${t.title}」の操作`}
                      title="操作（右クリックでも開きます）"
                      onClick={(e) => openMenu(e, t.id)}
                    >
                      <MoreIcon />
                    </button>
                  </td>
                </tr>
              </Fragment>
            );
          })}
          {/* まだ描いていない行があるときの目印（見えてきたら続きを描く） */}
          {rowLimit < tracks.length && (
            <tr ref={moreRef} className="tt-more" aria-hidden="true">
              <td colSpan={colCount} />
            </tr>
          )}
        </tbody>
      </table>

      {/* 選んだ曲をまとめて操作する帯（一覧の下端に貼り付き、スクロールしても見える） */}
      {selectedIds.length > 0 && (
        <div className="selbar" role="toolbar" aria-label="選んだ曲の操作">
          <span className="selbar-count">{selectedIds.length} 曲を選択中</span>
          <button
            type="button"
            className="btn"
            disabled={lib.busy}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setPicker((cur) => (cur ? null : { x: r.left, y: r.top - 6 }));
            }}
          >
            <PlusIcon />
            プレイリストに追加
          </button>
          <button type="button" className="btn" onClick={() => lib.queueNext(tracks.filter((t) => selected.has(t.id)))}>
            次に再生
          </button>
          <button type="button" className="btn" onClick={() => lib.queueLast(tracks.filter((t) => selected.has(t.id)))}>
            キューの最後に追加
          </button>
          {playlist && (
            <button
              type="button"
              className="btn"
              disabled={lib.busy}
              onClick={() => {
                void lib.removeFromPlaylist(playlist, selectedIds);
                clearSelection();
              }}
            >
              このプレイリストから外す
            </button>
          )}
          <button type="button" className="link selbar-clear" onClick={clearSelection}>
            選択を解除
          </button>
        </div>
      )}

      {picker && <TrackMenu x={picker.x} y={picker.y} above onClose={() => setPicker(null)} entries={playlistEntries(selectedIds)} />}
      {menu && menuTrack && <TrackMenu x={menu.x} y={menu.y} entries={menuEntries(menuTrack)} onClose={closeMenu} />}
      {info && <TrackInfo track={info} where={where} offline={lib.offline[info.id] !== undefined} onClose={() => setInfo(null)} />}
      {relink && <RelinkDialog track={relink} onClose={() => setRelink(null)} />}
      {confirmRemove && (
        <ConfirmDialog
          title="ライブラリから外しますか？"
          danger
          confirmLabel="外す"
          busy={lib.busy}
          body={
            <>
              「{confirmRemove.title}」をライブラリから外します。プレイリストからも外れます。
              <br />
              Qi Drive の音声ファイルは消えません（もう一度登録すれば戻せます）。
            </>
          }
          onCancel={() => setConfirmRemove(null)}
          onConfirm={() => {
            const target = confirmRemove;
            setConfirmRemove(null);
            void lib.removeFromLibrary(target.id);
          }}
        />
      )}
      {newPlaylistFor && (
        <PromptDialog
          title="新しいプレイリスト"
          label="プレイリストの名前"
          placeholder="例：朝のリスト"
          confirmLabel={newPlaylistFor.length === 1 ? "作って追加" : `作って ${newPlaylistFor.length} 曲を追加`}
          validate={playlistNameError}
          busy={lib.busy}
          onCancel={() => setNewPlaylistFor(null)}
          onSubmit={(name) => {
            const target = newPlaylistFor;
            setNewPlaylistFor(null);
            clearSelection();
            void lib.createPlaylist(name, target);
          }}
        />
      )}
    </>
  );
}
