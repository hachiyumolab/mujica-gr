// スマホのホーム・ライブラリのタブのいちばん上に置く見出し。
// 1 段目：ホームは Muj¡c@ のマークと名前、ライブラリはタブの名前。右に設定のボタン。
// 2 段目：タブの中の切り替え（ホームは おすすめ｜振り返り｜ゲーム、ライブラリは プレイリスト｜アーティスト…）。
// 切り替えは横に並べ、入りきらないときは横に払って送る（項目が増えても、タブの数は増やさない）。
import { useEffect, useRef, type ReactNode } from "react";
import { t } from "./i18n";
import type { MessageKey } from "./i18n/messages";
import type { View } from "./library/LibraryContext";

export type TabHeadKind = "home" | "library";

// タブごとの切り替えの並び
export const TAB_SECTIONS: Record<TabHeadKind, { view: View; label: MessageKey }[]> = {
  home: [
    { view: "home", label: "nav.recommend" },
    { view: "reflection", label: "nav.reflection" },
    { view: "game", label: "nav.game" },
  ],
  library: [
    { view: "playlists", label: "nav.playlists" },
    { view: "artists", label: "nav.artists" },
    { view: "albums", label: "nav.albums" },
    { view: "genres", label: "nav.genres" },
    { view: "songs", label: "nav.songs" },
  ],
};

type Props = {
  kind: TabHeadKind;
  current: View; // 今開いている切り替え
  onChoose: (view: View) => void;
  action: ReactNode; // 1 段目の右に置くボタン（設定）
};

export function MobileTabHead({ kind, current, onChoose, action }: Props) {
  // 選んでいる切り替えが端に隠れていたら、見える位置まで横に送る（ほかのタブから「曲」などへ戻ったとき）
  const chipsRef = useRef<HTMLElement>(null);
  useEffect(() => {
    chipsRef.current?.querySelector(".tab-chip.on")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [kind, current]);
  return (
    <div className="tab-head">
      <div className="tab-head-row">
        {kind === "home" ? (
          <div className="tab-head-brand">
            <span className="tab-head-mark" aria-hidden="true" />
            <span className="tab-head-wordmark">Muj¡c@</span>
          </div>
        ) : (
          <div className="tab-head-title">{t("nav.library")}</div>
        )}
        {action}
      </div>
      <nav className="tab-chips" ref={chipsRef} aria-label={t(kind === "home" ? "nav.home" : "nav.library")}>
        {TAB_SECTIONS[kind].map(({ view, label }) => (
          <button
            key={view}
            type="button"
            className={view === current ? "tab-chip on" : "tab-chip"}
            aria-current={view === current ? "page" : undefined}
            onClick={() => onChoose(view)}
          >
            {t(label)}
          </button>
        ))}
      </nav>
    </div>
  );
}
