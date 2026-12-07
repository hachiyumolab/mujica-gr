// スマホ幅の下タブバー。よく行く 5 か所（ホーム・曲・アルバム・アーティスト・設定）へ、親指で移る。
// 画面の下端までを背景にして、ホームインジケーターの余白（safe-area）はタブの下に足す。
import type { ReactNode } from "react";
import "./MobileTabBar.css";
import { AlbumIcon, ArtistIcon, GearIcon, HomeIcon, NoteIcon } from "./icons";
import { t } from "./i18n";
import type { MessageKey } from "./i18n/messages";
import type { View } from "./library/LibraryContext";

type Tab = { id: View | "settings"; label: MessageKey; icon: ReactNode };

const TABS: Tab[] = [
  { id: "home", label: "nav.home", icon: <HomeIcon /> },
  { id: "songs", label: "nav.songs", icon: <NoteIcon /> },
  { id: "albums", label: "nav.albums", icon: <AlbumIcon /> },
  { id: "artists", label: "nav.artists", icon: <ArtistIcon /> },
  { id: "settings", label: "nav.settings", icon: <GearIcon /> },
];

type Props = {
  /** 今開いている画面（"home"・"songs"・"settings" など） */
  screen: string;
  onView: (view: View) => void;
  onSettings: () => void;
};

export function MobileTabBar({ screen, onView, onSettings }: Props) {
  return (
    <nav className="mobile-tabs" aria-label={t("sidebar.menu")}>
      {TABS.map((tab) => {
        const active = screen === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            className={active ? "mobile-tab active" : "mobile-tab"}
            aria-current={active ? "page" : undefined}
            onClick={() => (tab.id === "settings" ? onSettings() : onView(tab.id))}
          >
            <span className="mobile-tab-icon" aria-hidden="true">{tab.icon}</span>
            <span className="mobile-tab-label">{t(tab.label)}</span>
          </button>
        );
      })}
    </nav>
  );
}
