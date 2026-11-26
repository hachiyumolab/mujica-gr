// 移動先を探す（曲のメニューの「移動先を探す」）。
// Qi Drive で動かした・名前を変えた曲の参照先を、同じファイル名の候補か、手で入れたパスに直す（曲 ID は変わらない）。
// 前は一覧の上に出していたが、下のほうの曲から開くと画面の外に出て見えなかった。小さな窓にして、どこから開いても目の前に出す。
import { useEffect, useState } from "react";
import type { RelinkCandidates } from "../../qiDrive/client";
import { formatSize } from "../../qiDrive/paths";
import type { Track } from "../libraryData";
import { Modal } from "../../ui/Dialog";
import { useLibrary } from "./LibraryContext";

type Props = {
  track: Track;
  onClose: () => void;
};

export function RelinkDialog({ track, onClose }: Props) {
  const lib = useLibrary();
  const [result, setResult] = useState<RelinkCandidates | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [manualPath, setManualPath] = useState("");

  // 開いたら候補を探す
  useEffect(() => {
    let live = true;
    lib.api
      .relinkCandidates(track.id)
      .then((r) => {
        if (live) setResult(r);
      })
      .catch((e: unknown) => {
        if (live) setError(String(e));
      });
    return () => {
      live = false;
    };
  }, [lib.api, track.id]);

  async function relinkTo(path: string) {
    if (await lib.relinkTo(track.id, path)) onClose();
  }

  return (
    <Modal
      title={`「${track.title}」の移動先`}
      onClose={onClose}
      wide
      actions={
        <button type="button" className="btn" onClick={onClose}>
          閉じる
        </button>
      }
    >
      <p className="modal-text">
        今の場所：<code className="relink-path">{track.sourcePath}</code>
      </p>
      {error && (
        <p className="field-error" role="alert">
          候補を探せませんでした：{error}
        </p>
      )}
      {!result && !error && <p className="modal-note">同じファイル名の候補を探しています…</p>}
      {result && (
        <>
          <p className="modal-note">
            {result.items.length === 0
              ? "同じファイル名の候補は見つかりませんでした。場所が分かれば、下にパスを入力して直せます。"
              : `同じファイル名の候補です${result.truncated ? "（多すぎるため一部のみ）" : ""}。サイズが一致するものが、同じファイルの見込みが高い候補です。`}
          </p>
          {result.items.length > 0 && (
            <ul className="relink-list">
              {result.items.map((c) => (
                <li key={c.path} className="relink-item">
                  <span className="relink-path">{c.path}</span>
                  <span className="relink-meta">
                    {formatSize(c.size)}
                    {c.size_matches && <span className="relink-match">サイズ一致</span>}
                    {c.already_registered && <span className="relink-tag">登録済み</span>}
                  </span>
                  <button type="button" className="btn" disabled={lib.busy} onClick={() => void relinkTo(c.path)}>
                    ここに直す
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <form
        className="relink-manual"
        onSubmit={(e) => {
          e.preventDefault();
          if (manualPath.trim()) void relinkTo(manualPath.trim());
        }}
      >
        <label className="field-label" htmlFor="relink-manual-path">
          パスを入力して直す
        </label>
        <div className="field-row">
          <input
            id="relink-manual-path"
            className="field-input mono"
            placeholder="例：音楽/夏/海.flac"
            spellCheck={false}
            value={manualPath}
            onChange={(e) => setManualPath(e.target.value)}
          />
          <button type="submit" className="btn" disabled={lib.busy || !manualPath.trim()}>
            このパスに直す
          </button>
        </div>
      </form>
    </Modal>
  );
}
