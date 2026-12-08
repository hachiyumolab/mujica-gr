// スマホの「ライブラリ」のタブの入口。プレイリスト・アーティスト・アルバム・曲・ジャンルへの行を並べる
// （デスクトップでは、サイドバーの「ライブラリ」の欄が同じ役目をする）。
import type { ReactNode } from "react";
import { AlbumIcon, ArtistIcon, ChevronRightIcon, GenreIcon, NoteIcon, PlaylistIcon } from "../icons";
import { t } from "../i18n";
import type { MessageKey } from "../i18n/messages";
import type { View } from "../library/LibraryContext";

const ROWS: { view: View; label: MessageKey; icon: ReactNode }[] = [
  { view: "playlists", label: "nav.playlists", icon: <PlaylistIcon /> },
  { view: "artists", label: "nav.artists", icon: <ArtistIcon /> },
  { view: "albums", label: "nav.albums", icon: <AlbumIcon /> },
  { view: "songs", label: "nav.songs", icon: <NoteIcon /> },
  { view: "genres", label: "nav.genres", icon: <GenreIcon /> },
];

type Props = {
  onView: (view: View) => void;
  action: ReactNode; // ページ名の右に置くボタン（設定）
};

export function LibraryIndex({ onView, action }: Props) {
  return (
    <div className="lib-index">
      <div className="page-title-row">
        <h1 className="page-title">{t("nav.library")}</h1>
        {action}
      </div>
      <ul className="lib-index-list">
        {ROWS.map(({ view, label, icon }) => (
          <li key={view}>
            <button type="button" className="lib-index-row" onClick={() => onView(view)}>
              <span className="lib-index-icon" aria-hidden="true">{icon}</span>
              <span className="lib-index-label">{t(label)}</span>
              <ChevronRightIcon className="lib-index-chevron" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
