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
import { DOUBLE_TAP_SEEK_SEC, registerTap, sideOf, type TapMemory, type TapSide } from "./doubleTapSeek";

// 「次に再生」は、キューの残り全部をスクロールして見られる。全曲を再生しているときは数千曲になるので、
// はじめはこの数だけ描き、下の端に近づいたら同じ数ずつ足す
const NEXT_PAGE = 50;
const NEXT_MORE_PX = 240; // 下の端からこの距離まで来たら、続きを描く

type Props = {
  onClose: () => void;
  playlistRequest: boolean;
  onPlaylistRequestHandled: () => void;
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

  // お気に入り・スター付きは、曲名の下のハートと星で付け外しするので、ここには出さない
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
        title={compact ? t("now.addToPlaylist") : t("app.withKey", { label: t("now.addToPlaylist"), key: "P" })}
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
      {menu && createPortal(<TrackMenu {...menu} anchor entries={entries} onClose={closeMenu} />, document.body)}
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

// 指の端末の再生画面は、下から出るシート。指に付いて下がり、離したところで閉じるか戻るかを決める
const SHEET_CLOSE_RATIO = 0.25; // 画面の高さのこの割合より下げて離したら閉じる
const SHEET_FLICK_SPEED = 0.6; // 下向きにこれより速く（px/ms）払って離したら、短くても閉じる
const SHEET_AXIS_PX = 6; // 縦か横かを決めるまでの動き
const SHEET_SETTLE_MS = 280; // 離したあと、閉じる・戻る動きの長さ
const SHEET_EASE = "cubic-bezier(0.2, 0.8, 0.2, 1)";
// 動きを減らす設定のときは、滑らせずにすぐ閉じる・戻す
const reduceMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

// ダブルタップの対象にしない場所（それぞれの操作がある所）
const TAP_IGNORE = "button, a, input, select, label, ol, dialog, .menu, .queue, [role=slider], [data-swipe-ignore]";
const CONTROLS_SIDE_PX = 48; // 下の操作の左右の余白も、操作の場所とみなす
const TAP_SLOP_PX = 12; // これより指が動いたら、タップではない（曲送りや、閉じる操作）
const TAP_MAX_MS = 300; // これより長く触れていたら、タップではない
const SKIPPED_MS = 700; // 「+10」を出しておく時間

export function NowPlaying({ onClose, notify, canDragToPlaylist, onOpenTrackDetail, mobile, playlistRequest, onPlaylistRequestHandled }: Props) {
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

  // P でこの画面を開いたあとは、通常の追加ボタンと同じメニューを出す。
  useLayoutEffect(() => {
    if (!playlistRequest) return;
    onPlaylistRequestHandled();
    if (playlistTrigger.current?.getAttribute("aria-expanded") === "false") {
      playlistTrigger.current.click();
    }
  }, [playlistRequest, onPlaylistRequestHandled]);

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

  // 指の端末：再生画面を、下から出るシートとして扱う。
  //   ・縦に動かすと、画面そのものが指に付いて下がる（スクロールの途中や、一覧・バーの上からは始めない）
  //   ・離したとき、十分に下げたか素早く払っていれば、下まで滑らせて閉じる。そうでなければ元へ戻す
  //   ・中身が画面に収まっているときは、上への動きで画面を動かさない（iPhone のゴムのような伸びも出さない）
  //   ・横の動きは曲送り（usePlayerSwipe）に任せる
  const sheet = useRef<{ close: () => void } | null>(null);
  const hasTrack = !!p.current;
  useEffect(() => {
    const screen = screenRef.current;
    if (!screen || !TOUCH || !mobile) {
      sheet.current = null;
      return;
    }
    const scroller = () => screen.querySelector<HTMLElement>(".now-main");
    // 後ろの画面がどれだけ見えているか（0：開ききっている、1：下まで下げた）を、アプリの枠に知らせる。
    // 後ろの見出し・中身・ミニプレーヤー・タブの濃さは、これに合わせて CSS で変わる
    const app = screen.closest<HTMLElement>(".app");
    const reveal = (ratio: number, animate: boolean) => {
      app?.style.setProperty("--now-behind", String(Math.round(Math.min(1, Math.max(0, ratio)) * 1000) / 1000));
      app?.style.setProperty("--now-settle", animate && !reduceMotion() ? `${SHEET_SETTLE_MS}ms` : "0s");
    };
    let start: { x: number; y: number } | null = null;
    let axis: "vertical" | "horizontal" | null = null;
    let offset = 0; // 今、下げている量
    let samples: { y: number; at: number }[] = []; // 離す直前の速さを測るための記録
    let settling = 0;

    const place = (y: number, animate: boolean) => {
      offset = y;
      screen.style.transition = animate && !reduceMotion() ? `transform ${SHEET_SETTLE_MS}ms ${SHEET_EASE}, background-color ${SHEET_SETTLE_MS}ms ${SHEET_EASE}` : "none";
      screen.style.transform = y > 0 ? `translateY(${y}px)` : "";
      reveal(y / Math.max(1, screen.clientHeight), animate);
      if (y > 0) screen.setAttribute("data-sheet-dragging", "");
      else screen.removeAttribute("data-sheet-dragging");
    };
    // 下まで滑らせてから閉じる（閉じるボタンからも使う）
    const close = () => {
      window.clearTimeout(settling);
      if (reduceMotion()) {
        onClose();
        return;
      }
      screen.style.pointerEvents = "none";
      place(screen.clientHeight, true);
      settling = window.setTimeout(onClose, SHEET_SETTLE_MS);
    };
    sheet.current = { close };

    const onStart = (e: TouchEvent) => {
      const target = e.target as Element;
      let scrolled = false;
      for (let el: Element | null = target; el && screen.contains(el); el = el.parentElement) scrolled ||= el.scrollTop > 0;
      // 一覧（キュー）・バー・メニュー・窓の上と、2 本指の操作は、それぞれの操作に任せる
      start = e.touches.length === 1 && !scrolled && !target.closest("ol, input, .menu, .queue, dialog, [data-swipe-ignore]")
        ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
      axis = null;
      samples = start ? [{ y: start.y, at: e.timeStamp }] : [];
    };
    const onMove = (e: TouchEvent) => {
      if (!start || e.touches.length !== 1) return;
      const dx = e.touches[0].clientX - start.x;
      const dy = e.touches[0].clientY - start.y;
      if (!axis) {
        if (Math.abs(dx) < SHEET_AXIS_PX && Math.abs(dy) < SHEET_AXIS_PX) {
          // まだ向きが決まらない間も、縦寄りならスクロールを始めさせない（始まると、あとから止められない）
          if (Math.abs(dy) >= Math.abs(dx)) e.preventDefault();
          return;
        }
        axis = Math.abs(dy) > Math.abs(dx) ? "vertical" : "horizontal";
      }
      if (axis !== "vertical") return;
      const main = scroller();
      const overflows = !!main && main.scrollHeight - main.clientHeight > 1;
      if (dy < 0 && overflows) {
        // 収まらない小さな画面では、上への動きはふつうのスクロールにする
        start = null;
        place(0, true);
        return;
      }
      e.preventDefault();
      samples.push({ y: e.touches[0].clientY, at: e.timeStamp });
      if (samples.length > 6) samples.shift();
      place(Math.max(0, dy), false);
    };
    const onEnd = () => {
      if (!start || axis !== "vertical") {
        start = null;
        return;
      }
      start = null;
      const first = samples[0];
      const last = samples[samples.length - 1];
      const speed = first && last && last.at > first.at ? (last.y - first.y) / (last.at - first.at) : 0;
      if (offset > 0 && (offset > screen.clientHeight * SHEET_CLOSE_RATIO || speed > SHEET_FLICK_SPEED)) close();
      else place(0, true);
    };
    const onCancel = () => {
      start = null;
      place(0, true);
    };
    screen.addEventListener("touchstart", onStart, { passive: true });
    screen.addEventListener("touchmove", onMove, { passive: false });
    screen.addEventListener("touchend", onEnd, { passive: true });
    screen.addEventListener("touchcancel", onCancel, { passive: true });
    return () => {
      window.clearTimeout(settling);
      sheet.current = null;
      app?.style.removeProperty("--now-behind");
      app?.style.removeProperty("--now-settle");
      screen.removeEventListener("touchstart", onStart);
      screen.removeEventListener("touchmove", onMove);
      screen.removeEventListener("touchend", onEnd);
      screen.removeEventListener("touchcancel", onCancel);
    };
  }, [hasTrack, mobile, onClose]);
  // 指の端末：左側をダブルタップで 10 秒戻し、右側で 10 秒送り（ボタン・リンク・下の操作の上では反応しない）
  const [skipped, setSkipped] = useState<{ side: TapSide; key: number } | null>(null);
  const seekBy = useRef(p.seekBy);
  seekBy.current = p.seekBy;
  useEffect(() => {
    const screen = screenRef.current;
    if (!screen || !TOUCH || !mobile) return;
    let down: { x: number; y: number; at: number } | null = null;
    let memory: TapMemory = null;
    // 下の操作（バー・再生ボタン）の高さから下は、ボタンのすき間でも反応させない
    const onControls = (x: number, y: number) => {
      const box = screen.querySelector(".now-controls")?.getBoundingClientRect();
      return !!box && y >= box.top - TAP_SLOP_PX && x >= box.left - CONTROLS_SIDE_PX && x <= box.right + CONTROLS_SIDE_PX;
    };
    const onStart = (e: TouchEvent) => {
      const target = e.target as Element;
      down = e.touches.length === 1 && !target.closest(TAP_IGNORE) && !onControls(e.touches[0].clientX, e.touches[0].clientY)
        ? { x: e.touches[0].clientX, y: e.touches[0].clientY, at: e.timeStamp } : null;
      if (!down) memory = null;
    };
    const onEnd = (e: TouchEvent) => {
      if (!down || e.touches.length > 0) return;
      const touch = e.changedTouches[0];
      const tapped = Math.hypot(touch.clientX - down.x, touch.clientY - down.y) <= TAP_SLOP_PX && e.timeStamp - down.at <= TAP_MAX_MS;
      down = null;
      const box = screen.getBoundingClientRect();
      const result = registerTap(memory, tapped ? sideOf(touch.clientX - box.left, box.width) : null, e.timeStamp);
      memory = result.memory;
      if (!result.seek) return;
      e.preventDefault(); // 2 回目のタップで、画面の拡大や文字の選択が起きないように
      seekBy.current(result.seek === "back" ? -DOUBLE_TAP_SEEK_SEC : DOUBLE_TAP_SEEK_SEC);
      setSkipped({ side: result.seek, key: e.timeStamp });
    };
    screen.addEventListener("touchstart", onStart, { passive: true });
    screen.addEventListener("touchend", onEnd, { passive: false });
    return () => {
      screen.removeEventListener("touchstart", onStart);
      screen.removeEventListener("touchend", onEnd);
    };
  }, [hasTrack, mobile]);
  useEffect(() => {
    if (!skipped) return;
    const timer = window.setTimeout(() => setSkipped(null), SKIPPED_MS);
    return () => window.clearTimeout(timer);
  }, [skipped]);
  // 閉じるボタン：指の端末では、シートを下へ滑らせて閉じる
  const closeByButton = () => (sheet.current ? sheet.current.close() : onClose());

  // 曲がなくなったら（ライブラリから外したなど）閉じる
  useEffect(() => {
    if (!p.current) onClose();
  }, [p.current, onClose]);

  const track = p.current;
  if (!track) return null;
  const art = track.art && coverAt(track.art, 960); // 大きく見せる画面だけ、大きい版を使う
  // 小さい版は下の帯ですでに読み込んである。大きい版が届くまで、これを下に敷いて先に見せる
  const smallArt = track.art && coverAt(track.art, 160);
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
        // 強くぼかして薄く敷くだけなので、小さい版で足りる（大きい版を待たずに出せる）
        <div className="now-bg" style={{ "--now-art": `url("${smallArt}")` } as CSSProperties} aria-hidden="true" />
      )}

      <button type="button" className="now-close" onClick={closeByButton} aria-label={t("player.closeNow")} title={t("now.closeHint")}>
        <BackIcon />
      </button>

      {skipped && (
        <div key={skipped.key} className="now-skipped" data-side={skipped.side} role="status">
          <span className="now-skipped-arrows" aria-hidden="true"><i /><i /><i /></span>
          <b>{skipped.side === "back" ? `−${DOUBLE_TAP_SEEK_SEC}` : `+${DOUBLE_TAP_SEEK_SEC}`}</b>
        </div>
      )}

      <div className="now-main">
        {/* スマホでは、曲の情報と操作を置いた残りの高さを、ジャケットの置き場所にする */}
        <div className="now-art-slot">
        <div className="now-art-stage">
          <DopagakiSpectrum />
          {canDrag && <span ref={dragPreview} className="now-drag-preview" aria-hidden="true">
            {art ? <img src={art} alt="" draggable={false} /> : <NoteIcon />}
          </span>}
          <div className="now-art" draggable={canDrag}
            style={smallArt ? { "--now-art-low": `url("${smallArt}")` } as CSSProperties : undefined}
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
            {/* 曲ごとに作り直す（同じ要素の src を替えると、新しい画像が届くまで前の曲のジャケットが残る） */}
            {art ? <img key={art} src={art} alt="" draggable={false} /> : <NoteIcon />}
          </div>
        </div>
        </div>
        <div className="now-info">
          <div className="now-track-details">
            <div className="now-kind" role={mobile && p.reconnecting ? "status" : undefined}>
              {p.reconnecting ? t("player.reconnecting") : t(p.isPlaying ? "now.playing" : "now.paused")}
            </div>
            {mobile && p.error && !p.reconnecting && <div className="now-playback-error" role="alert">{p.error}</div>}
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
