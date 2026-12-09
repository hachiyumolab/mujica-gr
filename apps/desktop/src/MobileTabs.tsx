// スマホ幅の、画面の下のタブ（ホーム・ライブラリ・検索）。
// 主な行き先をいつも見せておき、親指の届く場所から 1 回で移れるようにする（サイドバーを開く手間をなくす）。
// 振り返り（とゲーム）は、ホームのタブの中の切り替えに置く（毎日の入口ではないので、タブの枠を取らせない）
import type { ReactNode } from "react";
import { HomeIcon, LibraryIcon, SearchIcon } from "./icons";
import { t } from "./i18n";
import type { MessageKey } from "./i18n/messages";

export type MobileTab = "home" | "library" | "search";

const TABS: { tab: MobileTab; label: MessageKey; icon: ReactNode }[] = [
  { tab: "home", label: "nav.home", icon: <HomeIcon /> },
  { tab: "library", label: "nav.library", icon: <LibraryIcon /> },
  { tab: "search", label: "lib.search", icon: <SearchIcon /> },
];

type Props = {
  current: MobileTab;
  onTab: (tab: MobileTab) => void;
};

export function MobileTabs({ current, onTab }: Props) {
  return (
    <nav className="tabbar" aria-label={t("sidebar.menu")}>
      {TABS.map(({ tab, label, icon }) => (
        <button
          key={tab}
          type="button"
          className={tab === current ? "tab on" : "tab"}
          aria-current={tab === current ? "page" : undefined}
          onClick={() => onTab(tab)}
        >
          {icon}
          <span className="tab-label">{t(label)}</span>
        </button>
      ))}
    </nav>
  );
}
