import { useEffect, useRef, useState } from "react";
import { findCandidates, getTrack, messageFor, relinkTrack, rescanTrack } from "../mujica";
import type { CandidateList, Track } from "../mujica";

type Props = {
  url: string;
  track: Track;
  onUpdated: (track: Track) => void;
  onClose: () => void;
};

export function TrackFile({ url, track, onUpdated, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [candidates, setCandidates] = useState<CandidateList>();
  const [destination, setDestination] = useState("");
  const [busy, setBusy] = useState<"search" | "rescan" | "relink">();
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const lock = useRef(false);
  const writing = busy === "rescan" || busy === "relink";
  const registered = candidates?.items.some((entry) => entry.path === destination && entry.already_registered);

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);

  async function run(action: "search" | "rescan" | "relink") {
    if (lock.current) return;
    lock.current = true;
    setBusy(action);
    setError("");
    setNotice("");
    try {
      if (action === "search") {
        setCandidates(undefined);
        setCandidates(await findCandidates(url, track.id));
        return;
      }
      if (action === "relink") {
        // 候補を選んでいる間に別端末で参照先が変わった場合は、古い選択を破棄する。
        const latest = await getTrack(url, track.id);
        if (latest.source_path !== track.source_path) {
          onUpdated(latest);
          setDestination("");
          setCandidates(undefined);
          throw new Error("別の端末で参照先が変わりました。現在のファイルを確認してください。");
        }
      }
      const updated = action === "rescan"
        ? await rescanTrack(url, track.id)
        : await relinkTrack(url, track.id, destination);
      onUpdated({ ...updated, mediaRevision: Date.now() });
      setDestination("");
      setCandidates(undefined);
      setNotice(action === "rescan" ? "タグ情報を読み直しました。" : "参照先を変更しました。ライブラリから再生できます。");
    } catch (failure) {
      setError(messageFor(failure));
      if (action === "rescan") {
        // 元ファイルが見つからないと、サーバーは参照切れの状態も記録する。
        try { onUpdated(await getTrack(url, track.id)); } catch { /* 最初に発生したエラーを表示する。 */ }
      }
    } finally {
      lock.current = false;
      setBusy(undefined);
    }
  }

  function selectPath(path: string) {
    setDestination(path);
    setError("");
    setNotice("");
  }

  return (
    <dialog
      ref={dialog}
      className="confirm-dialog file-dialog"
      aria-labelledby="file-heading"
      onCancel={(event) => { if (writing) event.preventDefault(); }}
      onClose={onClose}
    >
      <h2 id="file-heading">曲のファイル</h2>
      <p><strong>{track.title ?? "曲名なし"}</strong></p>
      <p className="muted">現在の参照先</p>
      <p className="file-path">{track.source_path}</p>
      {track.source_missing && <p className="error">元のファイルが見つかりません。</p>}
      <div className="source-actions">
        <button className="secondary-button" disabled={!!busy} onClick={() => void run("rescan")}>タグを読み直す</button>
        <button className="secondary-button" disabled={!!busy} onClick={() => void run("search")}>同名ファイルを探す</button>
      </div>
      {candidates && (
        <fieldset className="file-candidates" disabled={!!busy}>
          <legend>移動先の候補</legend>
          {candidates.items.length === 0 && <p>同名の候補はありません。</p>}
          {candidates.items.map((item) => (
            <label key={item.path}>
              <input type="radio" name="candidate" checked={item.path === destination}
                disabled={item.already_registered} onChange={() => selectPath(item.path)} />
              <span>{item.path}<small>{item.already_registered ? "別の曲として登録済み" : item.size === null
                ? "サイズ不明" : item.size_matches ? "登録時と同じサイズ" : "登録時とサイズが異なります"}</small></span>
            </label>
          ))}
          {candidates.truncated && <p>検索上限に達しました。候補にない場合はパスを入力してください。</p>}
        </fieldset>
      )}
      <label className="file-input">新しい参照先（Qi Drive内のパス）
        <input value={destination} disabled={!!busy} onChange={(event) => selectPath(event.target.value)}
          placeholder="Music/Album/track.flac" spellCheck={false} autoCapitalize="none" />
      </label>
      <p className="muted">ファイル名を変えた場合も、新しいパスを指定できます。</p>
      {busy && <p role="status">{busy === "search" ? "検索中…" : "音声ファイルを確認中…"}</p>}
      {error && <p role="alert" className="error">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      <div className="settings-actions">
        <button className="secondary-button" disabled={writing} onClick={() => dialog.current?.close()}>閉じる</button>
        <button className="primary-button" disabled={!!busy || !destination.trim() || destination === track.source_path || registered}
          onClick={() => void run("relink")}>この参照先に変更</button>
      </div>
    </dialog>
  );
}
