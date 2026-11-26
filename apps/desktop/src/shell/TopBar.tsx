// 上部のバー：戻る／進む → 検索 → （右端）テーマの切り替え。
// 根拠（docs/desktop-ux.md 4 章）：
//   ・戻る／進むは左端（ブラウザーと同じ場所）。深く進んだあとに戻る道
//   ・検索は戻る／進むのすぐ右（どちらも「移動」の操作なのでまとめる）。サイドバーを縮めても見える
//   ・テーマはめったに使わないので右端（design.md の決まり）
//   ・画面の題名は本文の見出しに置き、ここには置かない（同じ題名を二度出さない）
import { forwardRef } from "react";
import { BackIcon, ChevronRightIcon, CloseIcon, MenuIcon, MoonIcon, SearchIcon, SunIcon } from "../icons";

type Props = {
  showMenu: boolean; // 狭い幅で、サイドバーを開く三本線を出すか
  onMenu: () => void;
  canBack: boolean;
  canForward: boolean;
  onBack: () => void;
  onForward: () => void;
  query: string; // 検索の画面を開いているときの検索語（ほかの画面では空）
  onQuery: (q: string) => void;
  onClearQuery: () => void;
  theme: "light" | "dark";
  onToggleTheme: () => void;
};

export const TopBar = forwardRef<HTMLInputElement, Props>(function TopBar(
  { showMenu, onMenu, canBack, canForward, onBack, onForward, query, onQuery, onClearQuery, theme, onToggleTheme },
  searchRef,
) {
  return (
    <div className="topbar">
      {showMenu && (
        <button type="button" className="icon-btn" onClick={onMenu} aria-label="メニューを開く" title="メニュー">
          <MenuIcon />
        </button>
      )}
      <div className="history-btns">
        <button type="button" className="icon-btn round" disabled={!canBack} onClick={onBack} aria-label="戻る" title="戻る（Alt+←）">
          <BackIcon />
        </button>
        <button type="button" className="icon-btn round" disabled={!canForward} onClick={onForward} aria-label="進む" title="進む（Alt+→）">
          <ChevronRightIcon />
        </button>
      </div>
      <label className="search">
        <SearchIcon className="search-icon" />
        <input
          ref={searchRef}
          type="search"
          placeholder="曲・アルバム・アーティストを検索"
          aria-label="ライブラリを検索"
          value={query}
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => onQuery(e.target.value)}
          onKeyDown={(e) => {
            // Esc で検索をやめて、検索の前の画面に戻る
            if (e.key === "Escape") {
              e.preventDefault();
              onClearQuery();
              e.currentTarget.blur();
            }
          }}
        />
        {query ? (
          <button type="button" className="search-clear" aria-label="検索語を消す" title="検索語を消す（Esc）" onClick={onClearQuery}>
            <CloseIcon />
          </button>
        ) : (
          // キーボードの近道があることを、使う場所で知らせる
          <kbd className="search-kbd" aria-hidden="true">
            /
          </kbd>
        )}
      </label>
      <span className="grow" />
      <button
        type="button"
        className="icon-btn"
        onClick={onToggleTheme}
        aria-label={theme === "dark" ? "ライトにする" : "ダークにする"}
        title={theme === "dark" ? "ライトにする" : "ダークにする"}
      >
        {theme === "dark" ? <MoonIcon /> : <SunIcon />}
      </button>
    </div>
  );
});
