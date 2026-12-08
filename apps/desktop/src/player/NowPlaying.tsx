// 再生画面（プレーヤーのジャケットを押すと開く）。
// 今の曲を大きなジャケットで見せる。操作は画面下部のプレーヤーをそのまま使う（同じボタンを二重に置かない）。
import { NowControls } from "./NowControls";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { t } from "../i18n";
import type { CSSProperties, RefObject } from "react";
import { createPortal } from "react-dom";
import "./NowPlaying.css";
import { usePlayer } from "./PlayerContext";
import { formatTime } from "../screens/playback";
import { BackIcon, NoteIcon, PlusIcon } from "../icons";
import { DopagakiSpectrum } from "../DopagakiSpectrum";
import { startTrackDrag, useLibrary } from "../library/LibraryContext";
import { TrackMenu, type MenuEntry } from "../screens/TrackMenu";
import { usePlayerSwipe } from "./usePlayerSwipe";
import { playlistNameError } from "../screens/libraryData";
import { TrackArtistLinks, TrackMetadataLink, type OpenTrackDetail } from "./TrackMetadataLink";
import { TrackMarks } from "./TrackMarks";
import { isPersonalList } from "../listening/listeningData";
import { describeError } from "../qiDrive/errors";
import { coverAt, formatArtists } from "../screens/libraryData";
import { OverlayScrollbar } from "../OverlayScrollbar";
import { QueueGrip } from "./QueueGrip";
import { useQueueReorder } from "./useQueueReorder";
import { TOUCH } from "../screens/useLongPress";

// 「次に再生」は、キューの残り全部をスクロールして見られる。全曲を再生しているときは数千曲になるので、
// はじめはこの数だけ描き、下の端に近づいたら同じ数ずつ足す
const NEXT_PAGE = 50;
const NEXT_MORE_PX = 240; // 下の端からこの距離まで来たら、続きを描く

type Props = {
  onClose: () => void;
  notify: (message: string) => void;
  canDragToPlaylist: boolean; // 再生画面とサイドバーの一覧を同時に操作できる幅か
  onOpenTrackDetail: OpenTrackDetail;
  mobile?: boolean; // スマホ幅か（操作ボタンをこの画面の中に出す）
};

// compact：スマホの下の列に並べる、＋だけのボタン（押すと同じメニュー）
function NowPlayingPlaylistButton({ trackId, notify, trigger, onCreate, compact = false }: {
  trackId: string;
  notify: Props["notify"];
  trigger: RefObject<HTMLButtonElement | null>;
  onCreate: (id: string) => void;
  compact?: boolean;
}) {
  const { addToPlaylist, byId, online, playlists, loading } = useLibrary();
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [adding, setAdding] = useState(false);
  const entry = byId.get(trackId);
  const id = entry?.track.id ?? trackId;
  const deviceOnly = !!entry?.device && !entry.server;
  const closeMenu = useCallback(() => {
    setMenu(null);
    if (document.activeElement?.closest('[role="menu"]')) trigger.current?.focus();
  }, [trigger]);

  async function add(playlistId: string) {
    setAdding(true);
    try {
      notify(await addToPlaylist(playlistId, [id]));
    } catch (error) {
      notify(t("now.addFailed", { error: describeError(String(error)) }));
    } finally {
      setAdding(false);
    }
  }

  // ライク・スター付きは、曲名の下のハートと星で付け外しするので、ここには出さない
  const entries: MenuEntry[] = playlists.filter((playlist) => !isPersonalList(playlist.id)).map((playlist) => {
    const alreadyAdded = playlist.track_ids.includes(id);
    const needsUpload = playlist.scope === "server" && deviceOnly;
    return {
      kind: "item",
      label: alreadyAdded ? t("now.alreadyAdded", { name: playlist.name })
        : needsUpload && online ? t("now.uploadAndAdd", { name: playlist.name }) : playlist.name,
      disabled: !playlist.writable || alreadyAdded || (needsUpload && !online),
      onSelect: () => void add(playlist.id),
    };
  });
  if (entries.length) entries.unshift({ kind: "divider" });
  entries.unshift({ kind: "item", label: t("now.newPlaylistMenu"), onSelect: () => onCreate(id) });

  return (
    <div className={compact ? "now-playlist-mini" : "now-playlist"} onKeyDown={(event) => { if (menu && event.key === "Tab") closeMenu(); }}>
      <button
        ref={trigger}
        type="button"
        className={compact ? "pl-btn pl-mode" : "btn"}
        aria-label={compact ? t("now.addToPlaylist") : undefined}
        title={compact ? t("now.addToPlaylist") : undefined}
        aria-haspopup="menu"
        aria-expanded={!!menu}
        disabled={!entry || adding || loading}
        onMouseDown={(event) => { if (menu) event.stopPropagation(); }}
        onClick={(event) => {
          if (menu) {
            closeMenu();
            return;
          }
          const bounds = event.currentTarget.getBoundingClientRect();
          setMenu({ x: bounds.left, y: bounds.bottom + 4 });
        }}
      >
        <PlusIcon />{!compact && t("now.addToPlaylist")}
      </button>
      {menu && createPortal(<TrackMenu {...menu} entries={entries} onClose={closeMenu} />, document.body)}
    </div>
  );
}

function NewPlaylistDialog({ track, onClose, notify }: {
  track: { id: string; title: string };
  onClose: () => void;
  notify: Props["notify"];
}) {
  const { api } = useLibrary();
  const panel = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useLayoutEffect(() => {
    const dialog = panel.current;
    dialog?.showModal();
    input.current?.focus();
    return () => dialog?.close();
  }, []);

  async function save() {
    if (saving) return;
    const problem = playlistNameError(name);
    if (problem) {
      setError(problem);
      input.current?.focus();
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const created = await api.createPlaylist(name.trim(), [track.id]);
      notify(t("now.createdWithOne", { name: created.name }));
      onClose();
    } catch (error) {
      setError(t("now.createFailed", { error: describeError(String(error)) }));
      setSaving(false);
    }
  }

  return createPortal(
    <dialog ref={panel} className="modal now-new-playlist" aria-labelledby={titleId} aria-modal="true"
      onCancel={(event) => { event.preventDefault(); if (!saving) onClose(); }}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        if (!saving) onClose();
      }}>
      <h2 className="modal-title" id={titleId}>{t("now.newPlaylist")}</h2>
      <p className="now-new-playlist-track">{t("now.trackToAdd", { title: track.title })}</p>
      <form onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <label className="now-new-playlist-name">
          {t("now.playlistName")}
          <input ref={input} value={name} disabled={saving}
            onChange={(event) => { setName(event.currentTarget.value); setError(null); }} />
        </label>
        {error && <p className="now-new-playlist-error" role="alert">{error}</p>}
        <div className="modal-actions">
          <button type="button" className="btn" disabled={saving} onClick={onClose}>{t("common.cancel")}</button>
          <button type="submit" className="btn primary" disabled={saving || !name.trim()}>
            {t(saving ? "now.creating" : "now.createAndAdd")}
          </button>
        </div>
      </form>
      <OverlayScrollbar />
    </dialog>,
    document.body,
  );
}

const CLOSE_SWIPE_PX = 100; // 下にこれより長く払ったら、再生画面を閉じる

export function NowPlaying({ onClose, notify, canDragToPlaylist, onOpenTrackDetail, mobile }: Props) {
  const p = usePlayer();
  const screenRef = useRef<HTMLElement>(null);
  const dragPreview = useRef<HTMLSpanElement>(null);
  const playlistTrigger = useRef<HTMLButtonElement>(null);
  // 名前を入力している間に次の曲へ進んでも、メニューで選んだ曲を入れる。
  const [newPlaylistTrack, setNewPlaylistTrack] = useState<{ id: string; title: string } | null>(null);
  const closeNewPlaylist = () => {
    setNewPlaylistTrack(null);
    window.requestAnimationFrame(() => playlistTrigger.current?.focus());
  };
  const swipe = usePlayerSwipe(screenRef, p);
  const { byId } = useLibrary();
  const [nextLimit, setNextLimit] = useState(NEXT_PAGE);
  const allUpcoming = p.upcoming();
  const upcoming = allUpcoming.slice(0, nextLimit);
  const reorder = useQueueReorder(p.move);

  // Esc で閉じる
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault(); // この Esc は使った（ほかの「Esc で閉じる・外す」に重ねて効かせない）
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // 指の端末：下に払うと閉じる（一覧やバーの上、途中までスクロールしているところからは始めない）
  const hasTrack = !!p.current;
  useEffect(() => {
    const screen = screenRef.current;
    if (!screen || !TOUCH) return;
    let start: { x: number; y: number } | null = null;
    const onStart = (e: TouchEvent) => {
      const target = e.target as Element;
      let scrolled = false;
      for (let el: Element | null = target; el && screen.contains(el); el = el.parentElement) scrolled ||= el.scrollTop > 0;
      start = e.touches.length === 1 && !scrolled && !target.closest("ol, input, .menu, [data-swipe-ignore]")
        ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
    };
    const onEnd = (e: TouchEvent) => {
      if (!start) return;
      const dx = e.changedTouches[0].clientX - start.x;
      const dy = e.changedTouches[0].clientY - start.y;
      start = null;
      if (dy > CLOSE_SWIPE_PX && dy > Math.abs(dx) * 2) onClose();
    };
    screen.addEventListener("touchstart", onStart, { passive: true });
    screen.addEventListener("touchend", onEnd, { passive: true });
    return () => {
      screen.removeEventListener("touchstart", onStart);
      screen.removeEventListener("touchend", onEnd);
    };
  }, [hasTrack, onClose]);

  // 曲がなくなったら（ライブラリから外したなど）閉じる
  useEffect(() => {
    if (!p.current) onClose();
  }, [p.current, onClose]);

  const track = p.current;
  if (!track) return null;
  const art = track.art && coverAt(track.art, 960); // 大きく見せる画面だけ、大きい版を使う
  const catalogId = byId.get(track.id)?.track.id;
  // 作曲者（タグにある曲だけ）。押すと、その人のページで作曲した曲を見られる
  const composer = byId.get(track.id)?.track.composer?.trim();
  const canDrag = canDragToPlaylist && !!catalogId;
  const swipeOffset = swipe ? swipe.ratio * (swipe.dir === "right" ? 32 : -32) : 0;

  return (
    <section ref={screenRef} className="now" aria-label={t("now.label")} data-swiping={swipe ? "" : undefined}
      style={{ "--now-swipe-x": `${swipeOffset}px` } as CSSProperties}>
      {/* 背景：ジャケットをぼかして敷く（無ければブランドのグラデ） */}
      {art && (
        <div className="now-bg" style={{ "--now-art": `url("${art}")` } as CSSProperties} aria-hidden="true" />
      )}

      <button type="button" className="now-close" onClick={onClose} aria-label={t("player.closeNow")} title={t("now.closeHint")}>
        <BackIcon />
      </button>

      <div className="now-main">
        <div className="now-art-stage">
          <DopagakiSpectrum />
          {canDrag && <span ref={dragPreview} className="now-drag-preview" aria-hidden="true">
            {art ? <img src={art} alt="" draggable={false} /> : <NoteIcon />}
          </span>}
          <div className="now-art" draggable={canDrag}
            title={canDrag ? t("now.dragHint") : undefined}
            onDragStart={(event) => {
              if (!canDrag || !catalogId) return;
              startTrackDrag(event, [catalogId], track.title);
              const preview = dragPreview.current;
              if (!preview) return;
              // 小さな見本だけをブラウザーに渡し、元のジャケットはその場に残す。
              preview.style.visibility = "visible";
              event.dataTransfer.setDragImage(preview, preview.offsetWidth / 2, preview.offsetHeight / 2);
              window.requestAnimationFrame(() => preview.style.removeProperty("visibility"));
            }}
          >
            {art ? <img src={art} alt="" draggable={false} /> : <NoteIcon />}
          </div>
        </div>
        <div className="now-info">
          <div className="now-track-details">
            <div className="now-kind">{t(p.isPlaying ? "now.playing" : "now.paused")}</div>
            <h2 className="now-title">{track.title}</h2>
            <TrackArtistLinks text={track.artist} className="now-artist"
              onOpen={catalogId ? (name) => onOpenTrackDetail("artist", catalogId, name) : undefined} />
            <TrackMetadataLink kind="album" text={track.album} className="now-album"
              onOpen={catalogId ? () => onOpenTrackDetail("album", catalogId) : undefined} />
            {composer && (
              <div className="now-composer">
                <span className="now-composer-label">{t("now.composer")}</span>
                <TrackArtistLinks text={composer}
                  onOpen={catalogId ? (name) => onOpenTrackDetail("artist", catalogId, name) : undefined} />
              </div>
            )}
            <TrackMarks trackId={track.id} className="now-marks" onNotice={notify} />
          </div>
          {/* 曲送りで古い曲の追加メニューを閉じ、次の曲を誤って追加しない。
              スマホでは、キューなどと同じ下の列に＋だけで並べて、画面の高さに収める（縦にはみ出してスクロールさせない） */}
          {mobile && (
            <NowControls extra={
              <NowPlayingPlaylistButton key={track.id} compact trackId={track.id} notify={notify} trigger={playlistTrigger}
                onCreate={(id) => setNewPlaylistTrack({ id, title: track.title })} />
            } />
          )}
          {!mobile && (
            <NowPlayingPlaylistButton key={track.id} trackId={track.id} notify={notify} trigger={playlistTrigger}
              onCreate={(id) => setNewPlaylistTrack({ id, title: track.title })} />
          )}

          {upcoming.length > 0 && (
            <div className="now-next">
              <div className="now-next-label">
                {t("now.upNext")}
                <button type="button" className="queue-clear" onClick={p.clearUpcoming}>{t("queue.clear")}</button>
              </div>
              {/* この一覧だけがスクロールする（「次に再生」の見出しは動かない） */}
              <ol
                onScroll={(e) => {
                  const el = e.currentTarget;
                  if (nextLimit < allUpcoming.length && el.scrollHeight - el.scrollTop - el.clientHeight < NEXT_MORE_PX) {
                    setNextLimit((n) => n + NEXT_PAGE);
                  }
                }}
              >
                {upcoming.map(({ item, pos, id }) => (
                  <li key={id} {...reorder.rowProps(id)}>
                    <button type="button" onClick={() => p.playAt(pos)} title={t("queue.jump")}>
                      <span className="now-next-title">{item.title}</span>
                      <span className="now-next-artist">{formatArtists(item.artist)}</span>
                      <span className="now-next-time">{formatTime(item.durationSec)}</span>
                    </button>
                    <QueueGrip id={id} title={item.title} reorder={reorder} />
                  </li>
                ))}
                <OverlayScrollbar as="li" />
              </ol>
            </div>
          )}
        </div>
        <OverlayScrollbar />
      </div>
      {newPlaylistTrack && <NewPlaylistDialog track={newPlaylistTrack} onClose={closeNewPlaylist} notify={notify} />}
    </section>
  );
}
