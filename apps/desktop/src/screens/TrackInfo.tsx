// 曲の情報（曲のメニューの「曲の情報」で開く小さな窓）。
// タグの内容と、ファイルの場所・形式・状態を見せる。自宅サーバーで管理しているので、場所を確かめたい場面が多い。
import { useEffect, useRef, useState } from "react";
import type { Track } from "./libraryData";
import { formatTime } from "./playback";
import { CheckIcon } from "../icons";

type Props = {
  track: Track;
  where: "server" | "device" | "demo"; // サーバー（Qi Drive）の曲か、この端末の曲か、デモの曲か
  offline: boolean; // 端末に保存済みか（サーバーの曲のとき）
  savedQuality?: string; // 端末に保存した品質（「標準（AAC 160kbps）・自動で保存」など。保存していなければ無い）
  onClose: () => void;
};

export function TrackInfo({ track, where, offline, savedQuality, onClose }: Props) {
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
    ["曲名", track.title],
    ["アーティスト", track.artist],
    ["アルバムアーティスト", track.albumArtist],
    ["アルバム", track.album],
    ["ジャンル", track.genre || "—"],
    ["長さ", formatTime(track.durationSec)],
    ["形式", track.format || "—"],
    ...(savedQuality ? [["端末の保存", savedQuality] as [string, string]] : []),
  ];
  const unavailable = track.missing && !offline;
  const state = unavailable
    ? "Qi Drive にファイルが見つかりません（「移動先を探す」で直せます）"
    : where === "device"
      ? "この端末のライブラリの曲"
      : where === "demo"
        ? "デモの曲（実際の音声はなく、無音を流します）"
        : offline
          ? "この端末に保存済み"
          : "サーバーから再生";

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="track-info-title">
        <h2 id="track-info-title" className="modal-title">
          曲の情報
        </h2>
        <dl className="info-list">
          {rows.map(([k, v]) => (
            <div key={k} className="info-row">
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
          <div className="info-row">
            <dt>{where === "server" ? "Qi Drive の場所" : "ファイルの場所"}</dt>
            <dd className="info-path">
              <code>{track.sourcePath}</code>
              <button type="button" className="link" onClick={copyPath}>
                {copied ? (
                  <>
                    <CheckIcon className="info-check" />
                    コピーしました
                  </>
                ) : (
                  "コピー"
                )}
              </button>
            </dd>
          </div>
          <div className="info-row">
            <dt>状態</dt>
            <dd className={unavailable ? "info-warn" : ""}>{state}</dd>
          </div>
        </dl>
        <div className="modal-actions">
          <button ref={closeRef} type="button" className="btn" onClick={onClose}>
            閉じる
          </button>
        </div>
      </div>
    </div>
  );
}
