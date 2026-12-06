// 再生画面（プレーヤーのジャケットを押すと開く）。
// 今の曲を大きなジャケットで見せる。操作は画面下部のプレーヤーをそのまま使う（同じボタンを二重に置かない）。
import { useCallback, useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { createPortal } from "react-dom";
import "./NowPlaying.css";
import { usePlayer } from "./PlayerContext";
import { formatTime } from "../screens/playback";
import { BackIcon, NoteIcon, PlusIcon } from "../icons";
import { DopagakiSpectrum } from "../DopagakiSpectrum";
import { startTrackDrag, useLibrary } from "../library/LibraryContext";
import { TrackMenu, type MenuEntry } from "../screens/TrackMenu";
import { usePlayerSwipe } from "./usePlayerSwipe";

// 「次に再生」は、キューの残り全部をスクロールして見られる。全曲を再生しているときは数千曲になるので、
// はじめはこの数だけ描き、下の端に近づいたら同じ数ずつ足す
const NEXT_PAGE = 50;
const NEXT_MORE_PX = 240; // 下の端からこの距離まで来たら、続きを描く

type Props = {
  onClose: () => void;
  notify: (message: string) => void;
  canDragToPlaylist: boolean; // 再生画面とサイドバーの一覧を同時に操作できる幅か
};

function NowPlayingPlaylistButton({ trackId, notify }: { trackId: string; notify: Props["notify"] }) {
  const { addToPlaylist, byId, online, playlists } = useLibrary();
  const trigger = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [adding, setAdding] = useState(false);
  const entry = byId.get(trackId);
  const id = entry?.track.id ?? trackId;
  const deviceOnly = !!entry?.device && !entry.server;
  const closeMenu = useCallback(() => {
    setMenu(null);
    if (document.activeElement?.closest('[role="menu"]')) trigger.current?.focus();
  }, []);

  async function add(playlistId: string) {
    setAdding(true);
    try {
      notify(await addToPlaylist(playlistId, [id]));
    } catch (error) {
      notify(`追加できませんでした：${String(error)}`);
    } finally {
      setAdding(false);
    }
  }

  const entries: MenuEntry[] = playlists.map((playlist) => {
    const alreadyAdded = playlist.track_ids.includes(id);
    const needsUpload = playlist.scope === "server" && deviceOnly;
    return {
      kind: "item",
      label: alreadyAdded ? `${playlist.name}（追加済み）`
        : needsUpload && online ? `${playlist.name}（アップロードして追加）` : playlist.name,
      disabled: !playlist.writable || alreadyAdded || (needsUpload && !online),
      onSelect: () => void add(playlist.id),
    };
  });

  return (
    <div className="now-playlist" onKeyDown={(event) => { if (menu && event.key === "Tab") closeMenu(); }}>
      <button
        ref={trigger}
        type="button"
        className="btn"
        aria-haspopup="menu"
        aria-expanded={!!menu}
        disabled={!entry || adding || !playlists.some((playlist) => playlist.writable)}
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
        <PlusIcon />プレイリストに追加
      </button>
      {menu && createPortal(<TrackMenu {...menu} entries={entries} onClose={closeMenu} />, document.body)}
    </div>
  );
}

export function NowPlaying({ onClose, notify, canDragToPlaylist }: Props) {
  const p = usePlayer();
  const screenRef = useRef<HTMLElement>(null);
  const swipe = usePlayerSwipe(screenRef, p);
  const { byId } = useLibrary();
  const [nextLimit, setNextLimit] = useState(NEXT_PAGE);
  const allUpcoming = p.upcoming();
  const upcoming = allUpcoming.slice(0, nextLimit);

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

  // 曲がなくなったら（ライブラリから外したなど）閉じる
  useEffect(() => {
    if (!p.current) onClose();
  }, [p.current, onClose]);

  const track = p.current;
  if (!track) return null;
  const art = track.art;
  const catalogId = byId.get(track.id)?.track.id;
  const canDrag = canDragToPlaylist && !!catalogId;
  const swipeOffset = swipe ? swipe.ratio * (swipe.dir === "right" ? 32 : -32) : 0;

  return (
    <section ref={screenRef} className="now" aria-label="再生画面" data-swiping={swipe ? "" : undefined}
      style={{ "--now-swipe-x": `${swipeOffset}px` } as CSSProperties}>
      {/* 背景：ジャケットをぼかして敷く（無ければブランドのグラデ） */}
      {art && (
        <div className="now-bg" style={{ "--now-art": `url("${art}")` } as CSSProperties} aria-hidden="true" />
      )}

      <button type="button" className="now-close" onClick={onClose} aria-label="再生画面を閉じる" title="閉じる（Esc）">
        <BackIcon />
      </button>

      <div className="now-main">
        <div className="now-art-stage">
          <DopagakiSpectrum />
          <div className="now-art" draggable={canDrag}
            title={canDrag ? "サイドバーのプレイリストにドラッグして追加" : undefined}
            onDragStart={(event) => {
              if (canDrag && catalogId) startTrackDrag(event, [catalogId], track.title);
            }}
          >
            {art ? <img src={art} alt="" draggable={false} /> : <NoteIcon />}
          </div>
        </div>
        <div className="now-info">
          <div className="now-track-details">
            <div className="now-kind">{p.isPlaying ? "再生中" : "一時停止中"}</div>
            <h2 className="now-title">{track.title}</h2>
            <div className="now-artist">{track.artist}</div>
            <div className="now-album">{track.album}</div>
          </div>
          {/* 曲送りで古い曲の追加メニューを閉じ、次の曲を誤って追加しない。 */}
          <NowPlayingPlaylistButton key={track.id} trackId={track.id} notify={notify} />

          {upcoming.length > 0 && (
            <div className="now-next">
              <div className="now-next-label">次に再生</div>
              {/* この一覧だけがスクロールする（「次に再生」の見出しは動かない） */}
              <ol
                onScroll={(e) => {
                  const el = e.currentTarget;
                  if (nextLimit < allUpcoming.length && el.scrollHeight - el.scrollTop - el.clientHeight < NEXT_MORE_PX) {
                    setNextLimit((n) => n + NEXT_PAGE);
                  }
                }}
              >
                {upcoming.map(({ item, pos }) => (
                  <li key={pos}>
                    <button type="button" onClick={() => p.playAt(pos)} title="この曲へ飛ぶ">
                      <span className="now-next-title">{item.title}</span>
                      <span className="now-next-artist">{item.artist}</span>
                      <span className="now-next-time">{formatTime(item.durationSec)}</span>
                    </button>
                  </li>
                ))}
              </ol>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
