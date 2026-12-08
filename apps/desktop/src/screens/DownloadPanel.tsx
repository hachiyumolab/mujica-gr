// 一括ダウンロード（端末に保存）の進み具合のパネル。画面右下に出し、^ / ⌄ で開閉する。
//   閉じた状態：見出し（何曲目か）と、全体のバー、「中止」
//   開いた状態：今回の曲の一覧。1 曲ずつ「済・保存中（バー付き）・待機・失敗・中止」を出す
// 終わったあとも、結果を見られるよう残し、「×」で閉じる。
import "./DownloadPanel.css";
import { formatSize } from "../qiDrive/paths";
import { CheckIcon, ChevronRightIcon, CloseIcon, DownloadedIcon, WarningIcon } from "../icons";
import { headline, itemRatio, overallRatio, type DownloadBatch, type DownloadItem } from "./downloadBatch";
import { t } from "../i18n";
import { OverlayScrollbar } from "../OverlayScrollbar";
import { formatArtists } from "./libraryData";

type Props = {
  batch: DownloadBatch;
  open: boolean; // 曲の一覧を開いているか
  onToggle: () => void;
  onCancel: () => void;
  onClose: () => void; // 終わったあと、パネルを消す
};

// 曲の状態の文（保存中は、届いた大きさも出す）
function stateText(item: DownloadItem): string {
  switch (item.state) {
    case "waiting":
      return t("dp.waiting");
    case "done":
      return t("dp.done");
    case "failed":
      return t("dp.failed");
    case "cancelled":
      return t("dp.cancelled");
    case "active": {
      const ratio = itemRatio(item);
      if (ratio === null) return formatSize(item.received);
      return `${Math.round(ratio * 100)}%（${formatSize(item.received)} / ${formatSize(item.total)}）`;
    }
  }
}

export function DownloadPanel({ batch, open, onToggle, onCancel, onClose }: Props) {
  const current = batch.items.find((item) => item.state === "active");
  const overall = overallRatio(batch);
  return (
    <section className={open ? "dl-panel open" : "dl-panel"} role="status" aria-live="polite" aria-label={t("dp.label")}>
      <div className="dl-head">
        <DownloadedIcon className="dl-head-ic" />
        <div className="dl-head-text">
          <div className="dl-headline">{headline(batch)}</div>
          {/* 閉じていても、いま保存している曲名だけは見えるようにする */}
          {!batch.finished && current && !open && (
            <div className="dl-now" title={`${current.title} — ${formatArtists(current.artist)}`}>
              {current.title}
            </div>
          )}
        </div>
        {!batch.finished && (
          <button type="button" className="btn dl-cancel" disabled={batch.cancelling} onClick={onCancel}>
            {t("dp.cancel")}
          </button>
        )}
        <button
          type="button"
          className="dl-icon-btn"
          onClick={onToggle}
          aria-expanded={open}
          aria-label={t(open ? "dp.closeList" : "dp.openList")}
          title={t(open ? "dp.closeList" : "dp.openList")}
        >
          <ChevronRightIcon className={open ? "dl-chevron down" : "dl-chevron up"} />
        </button>
        {batch.finished && (
          <button type="button" className="dl-icon-btn" onClick={onClose} aria-label={t("lib.close")} title={t("lib.close")}>
            <CloseIcon />
          </button>
        )}
      </div>

      {/* 全体の進み具合（終わったら消す） */}
      {!batch.finished && (
        <div className="dl-bar" aria-hidden="true">
          <i style={{ width: `${overall * 100}%` }} />
        </div>
      )}

      {open && (
        <ol className="dl-list">
          {batch.items.map((item) => {
            const ratio = itemRatio(item);
            return (
              <li key={item.id} className={`dl-item s-${item.state}`}>
                <span className="dl-state-ic" aria-hidden="true">
                  {item.state === "done" ? <CheckIcon /> : item.state === "failed" ? <WarningIcon /> : null}
                </span>
                <div className="dl-item-body">
                  <div className="dl-item-title" title={`${item.title} — ${formatArtists(item.artist)}`}>
                    {item.title}
                  </div>
                  <div className="dl-item-meta" title={item.error}>
                    {item.artist && <span>{formatArtists(item.artist)} ・ </span>}
                    {stateText(item)}
                  </div>
                  {item.state === "active" && (
                    <div className={ratio === null ? "dl-bar thin busy" : "dl-bar thin"} aria-hidden="true">
                      <i style={{ width: `${(ratio ?? 0.3) * 100}%` }} />
                    </div>
                  )}
                </div>
              </li>
            );
          })}
          <OverlayScrollbar as="li" />
        </ol>
      )}
    </section>
  );
}
