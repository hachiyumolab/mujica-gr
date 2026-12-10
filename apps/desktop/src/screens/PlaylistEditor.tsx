// プレイリストの編集：曲の並べ替え（≡ のドラッグか ↑↓ キー）・削除・追加をまとめて行い、「保存」で反映する。
// 指で使う端末でも同じ操作になるように、ドラッグはポインターの動きで作った並び替えを使う。
import { useEffect, useMemo, useRef, useState } from "react";
import { useScrollTopOnFilter } from "./listScroll";
import { t } from "../i18n";
import { CloseIcon, NoteIcon, PlusIcon } from "../icons";
import { OverlayScrollbar } from "../OverlayScrollbar";
import { QueueGrip } from "../player/QueueGrip";
import { useQueueReorder } from "../player/useQueueReorder";
import { appendTrackId, formatArtists, matchTracks, moveTrackIdTo, withoutTrackId, type Track } from "./libraryData";
import "./PlaylistEditor.css";

const PAGE = 100; // 追加する曲の一覧で、一度に描く数

type Props = {
  name: string;
  trackIds: string[];
  tracks: Track[]; // ライブラリの曲
  art: (track: Track) => string | null;
  onSave: (trackIds: string[]) => Promise<boolean>; // 保存できたら true
  onClose: () => void;
};

export function PlaylistEditor({ name, trackIds, tracks, art, onSave, onClose }: Props) {
  // ライブラリに今は無い曲の ID も残したまま編集する（保存で消えないように）
  const [draft, setDraft] = useState(trackIds);
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [saving, setSaving] = useState(false);
  const changed = draft.length !== trackIds.length || draft.some((id, i) => id !== trackIds[i]);

  const byId = useMemo(() => new Map(tracks.map((track) => [track.id, track])), [tracks]);
  const rows = draft.flatMap((id) => byId.get(id) ?? []);
  const found = useMemo(() => (adding ? matchTracks(tracks, query) : []), [adding, tracks, query]);
  // 検索語を変えたら、候補の一覧を一番上から見せる（一覧そのものがスクロールする）
  const list = useRef<HTMLUListElement>(null);
  useScrollTopOnFilter(list, adding ? "add" : "edit", query.trim(), true);

  // 並び替えの部品は数の ID を使うので、曲ごとに番号を割り当てる
  const numbers = useRef(new Map<string, number>()).current;
  const numberOf = (id: string) => {
    if (!numbers.has(id)) numbers.set(id, numbers.size + 1);
    return numbers.get(id)!;
  };
  const idOf = (number: number) => [...numbers].find(([, n]) => n === number)?.[0] ?? "";
  const reorder = useQueueReorder((from, to, after) => {
    setDraft((cur) => moveTrackIdTo(cur, idOf(from), idOf(to), after) ?? cur);
  });

  // Esc：追加の画面なら戻る。変更が無ければ閉じる（変更があるときは、うっかり捨てないようにする）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      if (adding) setAdding(false);
      else if (!changed) onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [adding, changed, onClose]);

  async function save() {
    if (!changed) return onClose();
    setSaving(true);
    if (await onSave(draft)) onClose();
    else setSaving(false);
  }

  const thumb = (track: Track) => {
    const src = art(track);
    return <span className="pledit-art">{src ? <img src={src} alt="" loading="lazy" draggable={false} /> : <NoteIcon />}</span>;
  };
  const text = (track: Track) => (
    <span className="pledit-text">
      <span className="pledit-title">{track.title}</span>
      <span className="pledit-artist">{formatArtists(track.artist)}</span>
    </span>
  );

  return (
    <div className="modal-backdrop pledit-backdrop">
      <div className="modal pledit" role="dialog" aria-modal="true" aria-labelledby="pledit-title" data-swipe-ignore="">
        <h2 id="pledit-title" className="modal-title">{adding ? t("pledit.add") : t("pledit.title", { name })}</h2>
        {adding ? (
          <>
            <input type="search" className="pledit-search" autoFocus value={query} placeholder={t("pledit.search")}
              aria-label={t("pledit.search")} onChange={(e) => { setQuery(e.target.value); setLimit(PAGE); }} />
            <ul className="pledit-list" ref={list}>
              {found.slice(0, limit).map((track) => {
                const added = draft.includes(track.id);
                return (
                  <li key={track.id}>
                    <button type="button" className="pledit-pick" aria-pressed={added}
                      onClick={() => setDraft((cur) => (added ? withoutTrackId(cur, track.id) : appendTrackId(cur, track.id)) ?? cur)}>
                      {thumb(track)}
                      {text(track)}
                      <span className="pledit-mark" aria-hidden="true">{added ? "✓" : <PlusIcon />}</span>
                    </button>
                  </li>
                );
              })}
              {found.length === 0 && <li className="pledit-empty">{t("pledit.noMatch")}</li>}
              {found.length > limit && (
                <li><button type="button" className="btn pledit-more" onClick={() => setLimit((n) => n + PAGE)}>{t("pledit.more")}</button></li>
              )}
              <OverlayScrollbar as="li" />
            </ul>
            <div className="modal-actions">
              <button type="button" className="btn primary" onClick={() => setAdding(false)}>{t("pledit.done")}</button>
            </div>
          </>
        ) : (
          <>
            <button type="button" className="btn pledit-add" onClick={() => setAdding(true)}><PlusIcon />{t("pledit.add")}</button>
            <ol className="pledit-list">
              {rows.map((track) => (
                <li key={track.id} {...reorder.rowProps(numberOf(track.id))}>
                  {thumb(track)}
                  {text(track)}
                  <button type="button" className="pledit-remove" aria-label={t("pledit.remove", { title: track.title })}
                    title={t("lib.removeFromPlaylist")} onClick={() => setDraft((cur) => withoutTrackId(cur, track.id) ?? cur)}>
                    <CloseIcon />
                  </button>
                  <QueueGrip id={numberOf(track.id)} title={track.title} reorder={reorder} />
                </li>
              ))}
              {rows.length === 0 && <li className="pledit-empty">{t("lib.noSongsYet")}</li>}
              <OverlayScrollbar as="li" />
            </ol>
            <div className="modal-actions">
              <button type="button" className="btn" disabled={saving} onClick={onClose}>{t("common.cancel")}</button>
              <button type="button" className="btn primary" disabled={saving} onClick={() => void save()}>{t("lib.save")}</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
