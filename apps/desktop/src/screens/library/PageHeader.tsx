// 画面の見出し（全画面で同じ形：P7）。
//   [ジャケット]  種類（小さく）
//                 題名（大きく）
//                 補足（アーティスト・年・曲数・長さ）
//                 [再生] [シャッフル] [ … ]
// 再生・シャッフル・… は題名のすぐ下に左寄せ（目は題名を読んだあと、すぐ下に移る。右端だと目と手の動きが長くなる）。
// 並べ替えなど「見え方の設定」は、操作のボタンと離して右に置く（aside）。根拠は docs/desktop-ux.md 5-1。
import { useState } from "react";
import type { ReactNode } from "react";
import { MoreIcon, NoteIcon, PlayIcon, PlaylistIcon, ShuffleIcon } from "../../icons";
import { TrackMenu, type MenuEntry } from "../TrackMenu";

type Art =
  | { shape: "square"; src: string | null } // アルバム（四角）
  | { shape: "round"; src: string | null; letter: string } // アーティスト（丸。人は丸・アルバムは四角で見分ける）
  | { shape: "playlist" }; // プレイリスト（ブランドの色の四角）

type Props = {
  kind?: string; // 種類（アルバム・アーティスト・プレイリスト）。一覧の画面では出さない
  title: ReactNode;
  meta?: ReactNode;
  art?: Art;
  actions?: ReactNode;
  aside?: ReactNode;
};

export function PageHeader({ kind, title, meta, art, actions, aside }: Props) {
  return (
    <header className={art ? "ph has-art" : "ph"}>
      {art && <HeaderArt art={art} />}
      <div className="ph-info">
        {kind && <div className="ph-kind">{kind}</div>}
        <div className="ph-title-row">
          <h1 className="ph-title">{title}</h1>
          {aside && <div className="ph-aside">{aside}</div>}
        </div>
        {meta && <div className="ph-meta">{meta}</div>}
        {actions && <div className="ph-actions">{actions}</div>}
      </div>
    </header>
  );
}

function HeaderArt({ art }: { art: Art }) {
  if (art.shape === "playlist") {
    return (
      <div className="ph-art playlist" aria-hidden="true">
        <PlaylistIcon />
      </div>
    );
  }
  if (art.shape === "round") {
    return (
      <div className="ph-art round" aria-hidden="true">
        {art.src ? <img src={art.src} alt="" /> : <span className="ph-letter">{art.letter}</span>}
      </div>
    );
  }
  return <div className="ph-art" aria-hidden="true">{art.src ? <img src={art.src} alt="" /> : <NoteIcon />}</div>;
}

type PlayActionsProps = {
  disabled: boolean; // 曲が無いときは押せない
  onPlay: () => void;
  onShuffle: () => void;
  more?: MenuEntry[]; // 「…」に入れる、めったに使わない操作（名前の変更・削除・音声の追加など）
  moreLabel?: string;
};

// 見出しの操作のボタン。並び：再生（塗り）→ シャッフル → …（よく使う順。塗るのは主な操作 1 つだけ）
export function PlayActions({ disabled, onPlay, onShuffle, more, moreLabel = "そのほかの操作" }: PlayActionsProps) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  return (
    <>
      <button type="button" className="btn primary btn-lg" disabled={disabled} onClick={onPlay}>
        <PlayIcon />
        再生
      </button>
      <button type="button" className="btn btn-lg" disabled={disabled} onClick={onShuffle}>
        <ShuffleIcon />
        シャッフル
      </button>
      {more && more.length > 0 && (
        <button
          type="button"
          className="btn btn-lg btn-icon"
          aria-label={moreLabel}
          title={moreLabel}
          aria-haspopup="menu"
          aria-expanded={menu !== null}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setMenu((cur) => (cur ? null : { x: r.left, y: r.bottom + 4 }));
          }}
        >
          <MoreIcon />
        </button>
      )}
      {menu && more && <TrackMenu x={menu.x} y={menu.y} entries={more} onClose={() => setMenu(null)} />}
    </>
  );
}

// 名前の頭の 1 文字（ジャケットの無いアーティストや、縮めたサイドバーのプレイリストに出す）
export function initialOf(name: string): string {
  const trimmed = name.replace(/^[\s（(「『【[]+/, "");
  return ([...trimmed][0] ?? "♪").toUpperCase();
}
