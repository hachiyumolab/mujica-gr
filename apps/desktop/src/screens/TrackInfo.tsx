// 曲の情報（曲のメニューの「曲の情報」で開く小さな窓）。
// タグの内容と、ファイルの場所・形式・状態を見せる。自宅サーバーで管理しているので、場所を確かめたい場面が多い。
import { useEffect, useRef, useState } from "react";
import type { Track } from "./libraryData";
import { formatTime } from "./playback";
import { CheckIcon } from "../icons";
import { t } from "../i18n";
import { OverlayScrollbar } from "../OverlayScrollbar";

type Props = {
  track: Track;
  where: "server" | "device" | "demo"; // サーバーの曲か、この端末の曲か、デモの曲か
  offline: boolean; // 端末に保存済みか（サーバーの曲のとき）
  savedQuality?: string; // 端末に保存した品質（「標準（AAC 160kbps）・自動で保存」など。保存していなければ無い）
  onRefresh?: () => void; // ファイルから情報を読み直す（サーバーの曲だけ。無ければ、リンクを出さない）
  refreshing?: boolean; // 読み直しなどの処理中は、押せなくする
  onClose: () => void;
};

export function TrackInfo({ track, where, offline, savedQuality, onRefresh, refreshing, onClose }: Props) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const [copied, setCopied] = useState(false);

  // 開いたら「閉じる」にフォーカスし、Esc で閉じる
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault(); // この Esc は使った（ほかの「Esc で閉じる・外す」に重ねて効かせない）
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // 場所をクリップボードにコピーする（コピーできない環境では何もしない）
  async function copyPath() {
    try {
      await navigator.clipboard.writeText(track.sourcePath);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // コピーできない環境では、表示されている場所を手で選んでもらう
    }
  }

  // 表に並べる項目（空のものは「—」）
  const rows: [string, string][] = [
    [t("sort.title"), track.title],
    [t("sort.artist"), track.artist],
    [t("lib.albumArtistKind"), track.albumArtist],
    [t("sort.album"), track.album],
    [t("sort.genre"), track.genre || "—"],
    [t("ti.length"), formatTime(track.durationSec)],
    [t("ti.format"), track.format || "—"],
    ...(savedQuality ? [[t("ti.savedQuality"), savedQuality] as [string, string]] : []),
  ];
  const unavailable = track.missing && !offline;
  const state = unavailable
    ? t("ti.missing")
    : where === "device"
      ? t("ti.deviceLib")
      : where === "demo"
        ? t("ti.demo")
        : offline
          ? t("lib.savedHere")
          : t("ti.streamed");

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="track-info-title">
        <h2 id="track-info-title" className="modal-title">
          {t("lib.trackInfo")}
        </h2>
        <dl className="info-list">
          {rows.map(([k, v]) => (
            <div key={k} className="info-row">
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
          <div className="info-row">
            <dt>{t(where === "server" ? "ti.qiPlace" : "ti.filePlace")}</dt>
            <dd className="info-path">
              <code>{track.sourcePath}</code>
              <button type="button" className="link" onClick={copyPath}>
                {copied ? (
                  <>
                    <CheckIcon className="info-check" />
                    {t("ti.copied")}
                  </>
                ) : (
                  t("ti.copy")
                )}
              </button>
            </dd>
          </div>
          <div className="info-row">
            <dt>{t("ti.state")}</dt>
            <dd className={unavailable ? "info-warn" : ""}>{state}</dd>
          </div>
          {onRefresh && (
            <div className="info-row">
              <dt />
              <dd>
                <button type="button" className="link" disabled={refreshing} onClick={onRefresh}>
                  {t("ti.refresh")}
                </button>
              </dd>
            </div>
          )}
        </dl>
        <div className="modal-actions">
          <button ref={closeRef} type="button" className="btn" onClick={onClose}>
            {t("lib.close")}
          </button>
        </div>
        <OverlayScrollbar />
      </div>
    </div>
  );
}
