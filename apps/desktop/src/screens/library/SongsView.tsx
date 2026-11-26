// 曲の画面（ライブラリの全曲の表）。
// 見出しの再生・シャッフルで全曲を流せる（Windows のメディア プレーヤーの「シャッフルして再生」と同じ）。
// 表の見出しを押すと並べ替え（昇順 → 降順 → 元の並び）。選んだ並びは次に開いたときも使う。
import { useMemo, useState } from "react";
import { nextSort, sortTracks, type Sort, type SortKey } from "../libraryData";
import { formatTrackSummary } from "../format";
import { useNav } from "../../shell/NavContext";
import { useIdleQueue, useLibrary } from "./LibraryContext";
import { LibraryFrame } from "./Frame";
import { PageHeader, PlayActions } from "./PageHeader";
import { TrackTable } from "./TrackTable";

const SORT_KEY = "mujica.songSort"; // 曲の表の並びを、端末に覚えておく

function loadSort(): Sort {
  try {
    const raw = JSON.parse(window.localStorage.getItem(SORT_KEY) ?? "null");
    const keys: SortKey[] = ["title", "artist", "album", "genre", "time"];
    if (raw && keys.includes(raw.key) && (raw.dir === "asc" || raw.dir === "desc")) return raw;
  } catch {
    // 読めなければ元の並び
  }
  return null;
}

function saveSort(sort: Sort) {
  try {
    if (sort === null) window.localStorage.removeItem(SORT_KEY);
    else window.localStorage.setItem(SORT_KEY, JSON.stringify(sort));
  } catch {
    // 保存できない環境では、この回だけの並びにする
  }
}

export function SongsView() {
  const lib = useLibrary();
  const nav = useNav();
  const [sort, setSort] = useState<Sort>(loadSort);
  const shown = useMemo(() => sortTracks(lib.tracks, sort), [lib.tracks, sort]);
  const totalSec = useMemo(() => shown.reduce((sum, t) => sum + t.durationSec, 0), [shown]);
  useIdleQueue(shown);

  function changeSort(key: SortKey) {
    setSort((s) => {
      const next = nextSort(s, key);
      saveSort(next);
      return next;
    });
  }

  return (
    <section className="view">
      <LibraryFrame
        header={
          <PageHeader
            title="曲"
            meta={
              <>
                {formatTrackSummary(shown.length, totalSec)}
                {lib.loading && lib.total > lib.tracks.length && ` ・ 読み込み中（${lib.tracks.length} / ${lib.total} 曲）`}
              </>
            }
            actions={<PlayActions disabled={shown.length === 0} onPlay={() => lib.play(shown)} onShuffle={() => lib.shuffle(shown)} />}
          />
        }
      >
        <TrackTable
          tracks={shown}
          label="曲の一覧"
          stateKey={`songs-${nav.entryId}`}
          sort={sort}
          onSort={changeSort}
          showArt={lib.onServer && !lib.isDemo}
          reveal={nav.view.kind === "songs" ? nav.reveal : null}
        />
      </LibraryFrame>
    </section>
  );
}
