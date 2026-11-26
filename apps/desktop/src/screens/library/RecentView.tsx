// 最近追加した項目。アルバムを追加した日の新しい順に並べ、「この 7 日間」「この 30 日間」「それより前」に分ける。
// 曲を足した直後に、足したものがいちばん上にある（Qi Drive から追加 → ここで聴く、の入口）。
// 期間の見出しは、どのくらい前に足したかの目印（日付を 1 枚ずつ読まなくても分かる）。
import { useMemo } from "react";
import { albumTrackOrder, recentAlbumGroups } from "../browse";
import { useNav } from "../../shell/NavContext";
import { EmptyState } from "../../ui/EmptyState";
import { ClockIcon } from "../../icons";
import { useIdleQueue, useLibrary } from "./LibraryContext";
import { LibraryFrame } from "./Frame";
import { AlbumGrid } from "./Cards";
import { PageHeader } from "./PageHeader";

export function RecentView() {
  const lib = useLibrary();
  const nav = useNav();
  // 「今」は開いたときに一度だけ決める（描き直すたびに期間の境目が動かないように）
  const now = useMemo(() => Date.now(), []);
  const groups = useMemo(() => recentAlbumGroups(lib.albums, now), [lib.albums, now]);
  const idle = useMemo(
    () => groups.flatMap((g) => g.albums).flatMap((a) => albumTrackOrder(lib.tracksOfAlbum(a))),
    [groups, lib.tracksOfAlbum],
  );
  useIdleQueue(idle);

  return (
    <section className="view">
      <LibraryFrame header={<PageHeader title="最近追加した項目" meta="新しく追加したアルバムから順に並べています" />}>
        {groups.length === 0 ? (
          <EmptyState
            icon={<ClockIcon />}
            title="追加した日の分かるアルバムがありません"
            body="Qi Drive から曲を追加すると、ここに新しい順で並びます。"
            actions={
              <button type="button" className="btn primary" onClick={() => nav.openSettings("qidrive")}>
                Qi Drive から追加
              </button>
            }
          />
        ) : (
          groups.map((group) => (
            <section key={group.label} className="view-section" aria-label={group.label}>
              <h2 className="section-title">
                {group.label}
                <span className="section-count">{group.albums.length} 枚</span>
              </h2>
              <AlbumGrid albums={group.albums} label={`${group.label}に追加したアルバム`} />
            </section>
          ))
        )}
      </LibraryFrame>
    </section>
  );
}
