// プレイリストの画面。曲はプレイリストの並び順（並び順に意味があるので、見出しでの並べ替えはしない）。
// 行の間へドラッグして並べ替える（キーボードでは、メニューの「上へ移動」「下へ移動」）。
// 名前の変更と削除は「…」の中（めったに使わず、削除は取り返しがつかないので奥に置く：P6）。
import { useMemo, useState } from "react";
import { playlistNameError, playlistTracks } from "../libraryData";
import { formatTrackSummary } from "../format";
import { useNav } from "../../shell/NavContext";
import { ConfirmDialog, PromptDialog } from "../../ui/Dialog";
import { EmptyState } from "../../ui/EmptyState";
import { PlaylistIcon } from "../../icons";
import type { MenuEntry } from "../TrackMenu";
import { useIdleQueue, useLibrary } from "./LibraryContext";
import { LibraryFrame } from "./Frame";
import { PageHeader, PlayActions } from "./PageHeader";
import { TrackTable } from "./TrackTable";

export function PlaylistView({ id }: { id: string }) {
  const lib = useLibrary();
  const nav = useNav();
  const playlist = lib.playlists.find((p) => p.id === id) ?? null;
  const tracks = useMemo(() => (playlist ? playlistTracks(lib.tracks, playlist.track_ids) : []), [playlist, lib.tracks]);
  const totalSec = useMemo(() => tracks.reduce((sum, t) => sum + t.durationSec, 0), [tracks]);
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  useIdleQueue(tracks);

  if (!playlist) {
    return (
      <section className="view">
        <EmptyState
          icon={<PlaylistIcon />}
          title={lib.loading ? "読み込んでいます…" : "このプレイリストは見つかりません"}
          body={lib.loading ? undefined : "削除したか、別の参照先（サーバー／この端末）のプレイリストです。"}
          actions={
            !lib.loading && (
              <button type="button" className="btn primary" onClick={() => nav.navigate({ kind: "songs" })}>
                曲の一覧へ
              </button>
            )
          }
        />
      </section>
    );
  }

  const more: MenuEntry[] = lib.canEditPlaylists
    ? [
        { kind: "item", label: "名前を変更…", disabled: lib.busy, onSelect: () => setRenaming(true) },
        { kind: "divider" },
        { kind: "item", label: "プレイリストを削除…", danger: true, disabled: lib.busy, onSelect: () => setDeleting(true) },
      ]
    : [];

  return (
    <section className="view">
      <LibraryFrame
        header={
          <PageHeader
            kind="プレイリスト"
            title={playlist.name}
            art={{ shape: "playlist" }}
            meta={formatTrackSummary(tracks.length, totalSec)}
            actions={
              <PlayActions
                disabled={tracks.length === 0}
                onPlay={() => lib.play(tracks)}
                onShuffle={() => lib.shuffle(tracks)}
                more={more}
                moreLabel="プレイリストのそのほかの操作"
              />
            }
          />
        }
      >
        {tracks.length === 0 ? (
          <EmptyState
            icon={<PlaylistIcon />}
            title="まだ曲がありません"
            body="曲の「…」メニューの「プレイリストに追加」か、曲の行をサイドバーのこのプレイリストへドラッグして追加できます。"
            actions={
              <button type="button" className="btn" onClick={() => nav.navigate({ kind: "songs" })}>
                曲の一覧へ
              </button>
            }
          />
        ) : (
          <TrackTable
            tracks={tracks}
            label={`プレイリスト「${playlist.name}」の曲`}
            stateKey={`playlist-${nav.entryId}`}
            playlist={playlist}
            showArt={lib.onServer && !lib.isDemo}
            showGenre={false}
            reveal={nav.reveal}
          />
        )}
      </LibraryFrame>

      {renaming && (
        <PromptDialog
          title="プレイリストの名前を変更"
          label="新しい名前"
          initialValue={playlist.name}
          confirmLabel="変更"
          validate={playlistNameError}
          busy={lib.busy}
          onCancel={() => setRenaming(false)}
          onSubmit={(name) => {
            setRenaming(false);
            if (name !== playlist.name) void lib.renamePlaylist(playlist, name);
          }}
        />
      )}
      {deleting && (
        <ConfirmDialog
          title="プレイリストを削除しますか？"
          danger
          confirmLabel="削除"
          busy={lib.busy}
          body={<>「{playlist.name}」を削除します。入っている曲は、ライブラリにそのまま残ります。</>}
          onCancel={() => setDeleting(false)}
          onConfirm={async () => {
            setDeleting(false);
            if (await lib.deletePlaylist(playlist)) nav.navigate({ kind: "songs" });
          }}
        />
      )}
    </section>
  );
}
