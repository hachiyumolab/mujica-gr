// ライブラリの画面の共通の枠：デモの知らせ・読み込みの失敗・サーバーにつながらない・読み込み中・曲が無いとき。
// どの画面でも同じ所に同じ形で出す（P7）。中身（曲の表やカード）は、曲があるときだけ出す。
// 並び：知らせ（画面全体に関わる状態）→ 見出し → 中身。
// 知らせを見出しと表の間に置くと、見出しの再生・シャッフルと、それが効く表が離れてしまうため、いちばん上に置く（P5）。
import type { ReactNode } from "react";
import { isConnectionError } from "../../qiDrive/errors";
import { ServerUnreachable } from "../ServerUnreachable";
import { EmptyState } from "../../ui/EmptyState";
import { useNav } from "../../shell/NavContext";
import { useLibrary } from "./LibraryContext";
import { FolderIcon, LaptopIcon, WarningIcon } from "../../icons";

type Props = {
  header?: ReactNode; // 見出し（知らせの下、中身の上に置く）
  children: ReactNode;
};

export function LibraryFrame({ header, children }: Props) {
  const lib = useLibrary();
  const nav = useNav();
  const connError = lib.error !== null && isConnectionError(lib.error);

  return (
    <>
      {/* デモの知らせ：変更がサーバーに届かないことを、変更する場所で知らせる（P4） */}
      {lib.isDemo && (
        <div className="banner" role="status">
          <span>デモの曲を表示しています。変更はサーバーに届きません。</span>
          <button type="button" className="link" onClick={() => nav.openSettings("connection")}>
            接続先を設定する
          </button>
        </div>
      )}
      {lib.error && !connError && (
        <div className="banner danger" role="alert">
          <WarningIcon />
          <span>曲を読み込めませんでした：{lib.error}</span>
          <button type="button" className="link" disabled={lib.loading} onClick={lib.reload}>
            もう一度読み込む
          </button>
        </div>
      )}
      {header}
      {connError && lib.error ? (
        <ServerUnreachable
          baseUrl={lib.baseUrl}
          error={lib.error}
          busy={lib.loading}
          onRetry={lib.reload}
          onOpenSettings={() => nav.openSettings("connection")}
        />
      ) : lib.loading && lib.tracks.length === 0 ? (
        <div className="lib-loading" role="status">
          曲を読み込んでいます…
        </div>
      ) : lib.error && lib.tracks.length === 0 ? null : !lib.loading && lib.tracks.length === 0 ? (
        // 読み込みに失敗したときは「空です」と誤解させないよう、空の案内も中身も出さない（上の帯で、やり直せる）
        <LibraryEmpty />
      ) : (
        children
      )}
    </>
  );
}

// ライブラリに 1 曲も無いとき：曲を増やす場所へのボタンを出す
function LibraryEmpty() {
  const lib = useLibrary();
  const nav = useNav();
  if (!lib.onServer) {
    return (
      <EmptyState
        icon={<LaptopIcon />}
        title="この端末のライブラリは空です"
        body="この端末にある音声ファイルを取り込むと、サーバーにつながらなくても聴けます。サーバーの曲を取り込むこともできます。"
        actions={
          <>
            <button type="button" className="btn primary" disabled={lib.busy} onClick={() => void lib.importToDevice()}>
              音声ファイルを取り込む
            </button>
            <button type="button" className="btn" onClick={() => nav.openSettings("sync")}>
              サーバーと同期する
            </button>
          </>
        }
      />
    );
  }
  return (
    <EmptyState
      icon={<FolderIcon />}
      title="ライブラリに曲がありません"
      body="Qi Drive のフォルダを選んで、曲をライブラリに追加しましょう。音声ファイルは Qi Drive に置いたまま使います。"
      actions={
        <button type="button" className="btn primary" onClick={() => nav.openSettings("qidrive")}>
          Qi Drive から追加
        </button>
      }
    />
  );
}
