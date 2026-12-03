// 一覧の下端のステータスバー（Finder・Word・エクスプローラーと同じ場所）。
//   左：件数（「128 枚のアルバム」「2,345 曲・152 時間」など）
//   右：表／タイルの切り替え（「曲」のページだけ）と、タイルの大きさのスライダー（タイルを見せているときだけ）
// 大きさを変える操作は「右下」にあるもの、と多くの人が覚えているので、ここに置く。
import type { CSSProperties } from "react";
import { GridIcon, ListIcon } from "../icons";

type Props = {
  count: string;
  mode: "table" | "tiles" | null; // null なら、表／タイルの切り替えを出さない
  onMode: (mode: "table" | "tiles") => void;
  size: number | null; // null なら、タイルの大きさを出さない（表で見ているとき）
  min: number;
  max: number;
  onSize: (size: number) => void;
};

export function LibraryStatusBar({ count, mode, onMode, size, min, max, onSize }: Props) {
  return (
    <footer className="lib-statusbar" aria-label="一覧の情報と表示のしかた">
      <span className="lib-status-count">{count}</span>
      <div className="lib-status-tools">
        {mode !== null && (
          <div className="lib-status-mode" role="group" aria-label="表示のしかた">
            {(["table", "tiles"] as const).map((m) => (
              <button
                key={m}
                type="button"
                className={mode === m ? "on" : ""}
                aria-pressed={mode === m}
                aria-label={m === "table" ? "表で表示" : "タイルで表示"}
                title={m === "table" ? "表で表示" : "タイルで表示"}
                onClick={() => onMode(m)}
              >
                {m === "table" ? <ListIcon /> : <GridIcon />}
              </button>
            ))}
          </div>
        )}
        {size !== null && (
          <div className="lib-tile-size" title="タイルの大きさ">
            {/* 左：小さなタイルがたくさん、右：大きなタイル 1 枚 */}
            <GridIcon className="lib-tile-ic small" aria-hidden="true" />
            <input
              type="range"
              className="lib-range"
              min={min}
              max={max}
              step={4}
              value={size}
              aria-label="タイルの大きさ"
              // なぞった部分（左側）の割合。線の色分けに使う
              style={{ "--fill": `${((size - min) / (max - min)) * 100}%` } as CSSProperties}
              onChange={(e) => onSize(Number(e.target.value))}
            />
            <span className="lib-tile-ic large" aria-hidden="true" />
          </div>
        )}
      </div>
    </footer>
  );
}
