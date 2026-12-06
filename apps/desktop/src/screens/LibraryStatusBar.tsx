// 一覧の下端のステータスバー（デスクトップアプリの定番の場所）。
//   左：件数（「128 枚のアルバム」「2,345 曲・152 時間」など）
//   右：大きさのスライダー（タイルならタイルの大きさ、表なら行のジャケットの大きさ）と、いちばん右に表／タイルの切り替え
// 大きさを変える操作は「右下」にあるもの、と多くの人が覚えているので、ここに置く。
// 表／タイルの切り替えは、どのページにもあるので右端に固定する（切り替えても、ボタンの位置が動かないように）。
import type { CSSProperties } from "react";
import { GridIcon, ListIcon } from "../icons";
import { t } from "../i18n";

type Props = {
  count: string;
  mode: "table" | "tiles" | null; // null なら、表／タイルの切り替えを出さない
  onMode: (mode: "table" | "tiles") => void;
  size: number | null; // null なら、大きさのスライダーを出さない
  min: number;
  max: number;
  onSize: (size: number) => void;
  label: string; // 「タイルの大きさ」「ジャケットの大きさ」
};

export function LibraryStatusBar({ count, mode, onMode, size, min, max, onSize, label }: Props) {
  return (
    <footer className="lib-statusbar" aria-label={t("status.info")}>
      <span className="lib-status-count">{count}</span>
      <div className="lib-status-tools">
        {size !== null && (
          <div className="lib-tile-size" title={label}>
            {/* 左：小さく、右：大きく */}
            <GridIcon className="lib-tile-ic small" aria-hidden="true" />
            <input
              type="range"
              className="lib-range"
              min={min}
              max={max}
              step={4}
              value={size}
              aria-label={label}
              // なぞった部分（左側）の割合。線の色分けに使う
              style={{ "--fill": `${((size - min) / (max - min)) * 100}%` } as CSSProperties}
              onChange={(e) => onSize(Number(e.target.value))}
            />
            <span className="lib-tile-ic large" aria-hidden="true" />
          </div>
        )}
        {mode !== null && (
          <div className="lib-status-mode" role="group" aria-label={t("status.mode")}>
            {(["table", "tiles"] as const).map((m) => (
              <button
                key={m}
                type="button"
                className={mode === m ? "on" : ""}
                aria-pressed={mode === m}
                aria-label={t(m === "table" ? "status.table" : "status.tiles")}
                title={t(m === "table" ? "status.table" : "status.tiles")}
                onClick={() => onMode(m)}
              >
                {m === "table" ? <ListIcon /> : <GridIcon />}
              </button>
            ))}
          </div>
        )}
      </div>
    </footer>
  );
}
