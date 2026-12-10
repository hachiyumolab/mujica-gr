// アルバム・アーティスト・ジャンルの「表」の見せ方（小さなジャケット付きのリスト表示）。
// 左に小さなジャケット（アーティストは丸、ジャンルは色の四角）、右に名前と数字の列を並べる。
// 操作は「曲」の表とそろえる：クリックで選ぶ（⌘ で足す・Shift で範囲）、ダブルクリック・Enter で開く、
// ジャケットにホバーで ▶（再生）、右クリックでメニュー、ドラッグでサイドバーのプレイリストへ。
// 見出しを押すと、その列で並べ替える（並び順のメニューと同じ値）。
// 指の端末では、1 回押すと開き、長押しで選ぶ。
import type { CSSProperties, DragEvent, MouseEvent, ReactNode } from "react";
import { Fragment } from "react";
import { createPortal } from "react-dom";
import { ChevronRightIcon, PlayIcon } from "../icons";
import { MarqueeLabel } from "../MarqueeLabel";
import { dirLabels, type GroupSort, type GroupSortKey } from "./gridView";
import { t } from "../i18n";
import { TOUCH, useLongPress } from "./useLongPress";
import { useStickyHeadClip } from "./stickyHeadClip";

export type GroupRow = {
  key: string;
  title: string;
  sub?: string; // 名前の下の小さな文字（狭い幅で、アーティストなどを出す）
  thumb: ReactNode; // 左の小さなジャケット
  trackIds: string[];
  cells: Record<string, ReactNode>; // 列 id → 中身
};

export type GroupColumn = {
  id: string;
  label: string;
  className?: string;
  sortKey?: GroupSortKey; // 押すとこの値で並べ替える（無ければ押せない）
};

type Props = {
  rows: GroupRow[];
  titleLabel: string; // 名前の列の見出し（「アルバム」など）
  titleSortKey: GroupSortKey;
  columns: GroupColumn[];
  thumbShape: "square" | "round";
  thumbSize: number; // 左のジャケットの大きさ（px。下のスライダーで変える）
  sort: GroupSort;
  onSort: (key: GroupSortKey) => void;
  selected: Set<string>;
  onRowClick: (e: MouseEvent, key: string) => void;
  onToggle: (key: string) => void; // 指の端末：選ぶ・外す
  onOpen: (key: string) => void;
  onPlay: (row: GroupRow) => void;
  onMenu: (e: MouseEvent, row: GroupRow) => void;
  onDragRow: (e: DragEvent, row: GroupRow) => void;
  // 列見出しを、スクロールする本文の外に描くときの置き場所と、表の幅（px）。
  // 本文の表と同じ幅の枠に入れるので、列の幅がそろう
  headInto?: HTMLElement | null;
  headWidth?: number;
  // この行の上に、区切りの見出しの行を入れる（プレイリストの、最初からあるものと作ったもののあいだ）
  dividerBefore?: { key: string; label: string; extra?: ReactNode }; // extra：見出しの横に置くもの（並び順など）
  sortable?: boolean; // 列見出しを押して並べ替えられるか（はじめは できる）
  showHead?: boolean; // 列見出しを出すか（はじめは 出す）
};

export function GroupTable({
  rows, titleLabel, titleSortKey, columns, thumbShape, thumbSize, sort, onSort, selected, onRowClick, onToggle, onOpen, onPlay, onMenu, onDragRow,
  headInto, headWidth, dividerBefore, sortable = true, showHead = true,
}: Props) {
  const longPress = useLongPress();
  // 列見出しが本文の中で上に止まるとき、見出しの下に入った行を切り取る
  const headClip = useStickyHeadClip();
  const showSubtitle = !columns.some((column) => column.id === "artist");
  // 見出しのセル。今の並びの列には、向きの矢印を付ける
  const head = (label: string, className: string, sortKey?: GroupSortKey) => {
    if (!sortKey || !sortable) return <th key={label} className={className}>{label}</th>;
    const on = sort.key === sortKey;
    return (
      <th key={label} className={className} aria-sort={on ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
        {/* 見た目は「曲」の表の見出しと同じ（th-sort と向きの矢印） */}
        <button type="button" className={on ? "th-sort on" : "th-sort"} onClick={() => onSort(sortKey)}
          title={on ? t("grp.sortedHint", { label, dir: dirLabels(sortKey)[sort.dir] }) : t("grp.sortBy", { label })}>
          {label}
          {on && <ChevronRightIcon className={sort.dir === "asc" ? "sort-ind up" : "sort-ind down"} />}
        </button>
      </th>
    );
  };

  const style = { "--thumb": `${thumbSize}px` } as CSSProperties;
  // 列の幅は <col> で決める。固定レイアウトの表は、ふつう 1 行目のセルで列の幅を決めるが、
  // 列見出しが無く、1 行目が見出しの行（全部の列をまたぐ 1 つのセル）だと、列が等分になってしまうため
  const colgroup = (
    <colgroup>
      <col className="c-thumb" />
      <col className="c-name" />
      {columns.map((c) => <col key={c.id} className={c.className} />)}
    </colgroup>
  );
  const thead = (
    <thead>
      <tr>
        <th className="c-thumb" aria-label={t("grp.cover")} />
        {head(titleLabel, "c-name", titleSortKey)}
        {columns.map((c) => head(c.label, c.className ?? "", c.sortKey))}
      </tr>
    </thead>
  );

  return (
    // key：出す列が変わったら表を作り直す（Safari は、列を減らしても幅を計算し直さない）
    <table key={columns.map((c) => c.id).join()} ref={headClip} className="lib-table lib-group-table" style={style}>
      {colgroup}
      {!showHead ? null : headInto
        ? createPortal(
          <div className="lib-table-frame lib-table-head" style={{ width: headWidth }}>
            <table className="lib-table lib-group-table" style={style}>{colgroup}{thead}</table>
          </div>,
          headInto,
        )
        : thead}
      <tbody>
        {rows.map((row) => (
          <Fragment key={row.key}>
          {dividerBefore?.key === row.key && (
            <tr className="group-divider">
              <th colSpan={columns.length + 2} scope="colgroup">
                <div className="group-divider-head">{dividerBefore.label}{dividerBefore.extra}</div>
              </th>
            </tr>
          )}
          <tr
            tabIndex={0}
            draggable={!TOUCH}
            className={selected.has(row.key) ? "selected" : undefined}
            onPointerDown={(e) => longPress.start(e, () => onToggle(row.key))}
            onClick={(e) => {
              // 指の端末：1 回押すと開く。長押しで選び、選んでいるあいだは追加・解除
              if (!TOUCH) onRowClick(e, row.key);
              else if (longPress.consumed()) return;
              else if (selected.size > 0) onToggle(row.key);
              else onOpen(row.key);
            }}
            onDoubleClick={(e) => {
              if (!TOUCH && !e.metaKey && !e.ctrlKey && !e.shiftKey) onOpen(row.key);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") onOpen(row.key);
            }}
            onContextMenu={(e) => (TOUCH ? e.preventDefault() : onMenu(e, row))}
            onDragStart={(e) => onDragRow(e, row)}
          >
            <td className="c-thumb">
              {/* 小さなジャケット。ホバーで ▶ が重なり、押すとそのまとまりを再生（曲の表の行頭と同じ） */}
              <span
                className={thumbShape === "round" ? "group-thumb round" : "group-thumb"}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey) return; // 修飾キー付きは、行の選択として扱う
                  e.stopPropagation();
                  onPlay(row);
                }}
                title={t("player.play")}
              >
                {row.thumb}
                <PlayIcon className="art-play" />
              </span>
            </td>
            <td className="c-name">
              {/* 切れている文字は、乗せたセルだけ横に流す */}
              <MarqueeLabel text={row.title} className="group-name" title={row.title} />
              {showSubtitle && row.sub && <MarqueeLabel text={row.sub} className="title-sub" />}
            </td>
            {columns.map((c) => (
              <td key={c.id} className={c.className}>
                {/* 文字の列（アーティスト）は、切れたら乗せたときに流す。数の列は切れないので、そのまま */}
                {c.id === "artist" && typeof row.cells[c.id] === "string"
                  ? <MarqueeLabel text={row.cells[c.id] as string} className="cell-marquee" title={row.cells[c.id] as string} />
                  : row.cells[c.id]}
              </td>
            ))}
          </tr>
          </Fragment>
        ))}
      </tbody>
    </table>
  );
}
