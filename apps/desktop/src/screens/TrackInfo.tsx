// 曲の情報（曲のメニューの「曲の情報」で開く小さな窓）。
// タグの内容と、ファイルの場所・形式・音質・状態を見せる。自宅サーバーで管理しているので、場所を確かめたい場面が多い。
// 並び：曲を見分ける情報（曲名〜ジャンル）→ 収録の情報（年・番号）→ ファイルの情報（形式・音質・大きさ・場所）→ 状態。
// 知りたいことの順（何の曲か → どこに入っているか → どんなファイルか）に並べる。
import { useState } from "react";
import type { Track } from "./libraryData";
import { formatTime } from "./playback";
import { formatAddedDate, formatBitrate, formatSampleRate } from "./format";
import { formatSize } from "../qiDrive/paths";
import { CheckIcon } from "../icons";
import { Modal } from "../ui/Dialog";

type Props = {
  track: Track;
  where: "server" | "device" | "demo"; // サーバー（Qi Drive）の曲か、この端末の曲か、デモの曲か
  offline: boolean; // 端末に保存済みか（サーバーの曲のとき）
  onClose: () => void;
};

export function TrackInfo({ track, where, offline, onClose }: Props) {
  const [copied, setCopied] = useState(false);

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

  const number = [
    track.discNo !== null ? `ディスク ${track.discNo}` : null,
    track.trackNo !== null ? `${track.trackNo} 曲目` : null,
  ]
    .filter(Boolean)
    .join(" ・ ");

  // 表に並べる項目（空のものは「—」）
  const rows: [string, string][] = [
    ["曲名", track.title],
    ["アーティスト", track.artist],
    ["アルバムアーティスト", track.albumArtist],
    ["アルバム", track.album],
    ["ジャンル", track.genre || "—"],
    ["年", track.year !== null ? String(track.year) : "—"],
    ["番号", number || "—"],
    ["長さ", formatTime(track.durationSec)],
    ["形式", track.format || "—"],
  ];
  if (where === "server") {
    rows.push(
      ["ビットレート", formatBitrate(track.bitrateKbps)],
      ["サンプリング周波数", formatSampleRate(track.sampleRateHz)],
      ["ファイルの大きさ", formatSize(track.fileSize)],
      ["追加した日", formatAddedDate(track.addedAt)],
    );
  }
  const state = track.missing
    ? "Qi Drive にファイルが見つかりません（「移動先を探す」で直せます）"
    : where === "device"
      ? "この端末のライブラリの曲"
      : where === "demo"
        ? "デモの曲（実際の音声はなく、無音を流します）"
        : offline
          ? "端末に保存済み（通信がなくても聴けます）"
          : "サーバーから再生";

  return (
    <Modal
      title="曲の情報"
      onClose={onClose}
      actions={
        <button type="button" className="btn" onClick={onClose}>
          閉じる
        </button>
      }
    >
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
          <dd className={track.missing ? "info-warn" : ""}>{state}</dd>
        </div>
      </dl>
    </Modal>
  );
}
