// Qi Drive ブラウザー画面。
// Qi Drive のフォルダを閲覧し、選んだ音声ファイルを Mujica のライブラリに登録する。
import { useEffect, useState } from "react";
import "./QiDriveBrowser.css";
import { checkHealth, listFolder, registerTrack, startImportJob, type FolderListing } from "../qiDrive/client";
import { breadcrumbs, formatSize, joinPath, parentPath } from "../qiDrive/paths";
import { loadBaseUrl, saveBaseUrl } from "../qiDrive/settings";

export function QiDriveBrowser() {
  const [baseUrl, setBaseUrl] = useState(loadBaseUrl()); // Mujica API の接続先
  const [draftUrl, setDraftUrl] = useState(baseUrl); // 入力欄の値（保存前）
  const [path, setPath] = useState(""); // 今いるフォルダ（ルートは空文字）
  const [listing, setListing] = useState<FolderListing | null>(null);
  const [error, setError] = useState<string | null>(null); // 一覧の読み込みエラー
  const [notice, setNotice] = useState<string | null>(null); // 登録などの結果
  const [busy, setBusy] = useState(false); // 通信中（二重操作を防ぐ）

  // 接続先か場所が変わったら、フォルダの中身を読み直す
  useEffect(() => {
    if (!baseUrl) return;
    let cancelled = false;
    setError(null);
    listFolder(baseUrl, path)
      .then((result) => {
        if (!cancelled) setListing(result);
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setListing(null);
          setError(String(e));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [baseUrl, path]);

  // 接続先を保存し、接続確認をしてから一覧を開く
  async function connect() {
    const value = draftUrl.trim();
    setBusy(true);
    setNotice(null);
    try {
      await checkHealth(value);
      saveBaseUrl(value);
      setBaseUrl(value);
      setPath("");
      setNotice("接続できました");
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  // フォルダの中の音声をまとめて取り込む（進みは「取り込み状況」の画面で見られる）
  async function importFolder(name: string) {
    setBusy(true);
    setNotice(null);
    try {
      const job = await startImportJob(baseUrl, joinPath(path, name));
      setNotice(`取り込みを始めました：${job.source_path || "（ルート）"}。「取り込み状況」で進みを確認できます。`);
    } catch (e) {
      setNotice(`取り込めませんでした：${String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  // 音声ファイルをライブラリに登録する
  async function register(name: string) {
    setBusy(true);
    setNotice(null);
    try {
      const track = await registerTrack(baseUrl, joinPath(path, name));
      setNotice(`登録しました：${track.title ?? name}`);
    } catch (e) {
      setNotice(`登録できませんでした：${String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="screen qi-browser">
      <div className="card qi-settings">
        <label className="qi-label" htmlFor="qi-base-url">
          Mujica API の接続先
        </label>
        <div className="qi-row">
          <input
            id="qi-base-url"
            className="qi-input"
            value={draftUrl}
            placeholder="http://100.x.y.z:3920"
            onChange={(e) => setDraftUrl(e.target.value)}
          />
          <button type="button" className="qi-button" disabled={busy || !draftUrl.trim()} onClick={connect}>
            接続確認
          </button>
        </div>
      </div>

      {!baseUrl ? (
        <p className="qi-message">接続先を入力して「接続確認」を押してください。</p>
      ) : (
        <>
          <nav className="qi-crumbs" aria-label="現在のフォルダ">
            {breadcrumbs(path).map((crumb, i, all) => (
              <span key={crumb.path}>
                <button
                  type="button"
                  className="qi-crumb"
                  disabled={i === all.length - 1}
                  onClick={() => setPath(crumb.path)}
                >
                  {crumb.label}
                </button>
                {i < all.length - 1 && <span className="qi-sep">/</span>}
              </span>
            ))}
            {path && (
              <button type="button" className="qi-button qi-up" onClick={() => setPath(parentPath(path))}>
                ひとつ上へ
              </button>
            )}
          </nav>

          {notice && <p className="qi-message" role="status">{notice}</p>}
          {error && <p className="qi-error" role="alert">{error}</p>}

          {listing && listing.entries.length === 0 && <p className="qi-message">このフォルダは空です。</p>}

          {listing && listing.entries.length > 0 && (
            <ul className="qi-list">
              {listing.entries.map((entry) => (
                <li key={entry.name} className="qi-item">
                  {entry.kind === "folder" ? (
                    <button
                      type="button"
                      className="qi-name qi-folder"
                      disabled={busy}
                      onClick={() => setPath(joinPath(path, entry.name))}
                    >
                      {entry.name}
                    </button>
                  ) : (
                    <span className="qi-name">{entry.name}</span>
                  )}
                  <span className="qi-size">{entry.kind === "file" ? formatSize(entry.size) : ""}</span>
                  {entry.kind === "file" && (
                    <button type="button" className="qi-button" disabled={busy} onClick={() => register(entry.name)}>
                      ライブラリに登録
                    </button>
                  )}
                  {entry.kind === "folder" && (
                    <button type="button" className="qi-button" disabled={busy} onClick={() => importFolder(entry.name)}>
                      フォルダを取り込む
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
