// Qi Drive ブラウザー画面。
// Qi Drive のフォルダを閲覧し、選んだ音声ファイルを Mujica のライブラリに登録する。
import { useEffect, useState } from "react";
import "./QiDriveBrowser.css";
import { open } from "@tauri-apps/plugin-dialog";
import { listFolder, registerTrack, startImportJob, uploadFile, type FolderListing } from "../qiDrive/client";
import { breadcrumbs, formatSize, joinPath, parentPath } from "../qiDrive/paths";
import { loadBaseUrl } from "../qiDrive/settings";

type Props = {
  onOpenSettings: () => void; // 接続先が無いときに「設定を開く」で移る
};

export function QiDriveBrowser({ onOpenSettings }: Props) {
  // 接続先は「設定」画面で保存したものを使う（ここでは入力しない）
  const [baseUrl] = useState(loadBaseUrl);
  const [path, setPath] = useState(""); // 今いるフォルダ（ルートは空文字）
  const [listing, setListing] = useState<FolderListing | null>(null);
  const [error, setError] = useState<string | null>(null); // 一覧の読み込みエラー
  const [notice, setNotice] = useState<string | null>(null); // 登録などの結果
  const [busy, setBusy] = useState(false); // 通信中（二重操作を防ぐ）
  const [reload, setReload] = useState(0); // 増えると、一覧を読み直す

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
  }, [baseUrl, path, reload]);

  // フォルダの中の音声をまとめて取り込む（進みは「取り込み状況」の画面で見られる）
  // 端末の音声ファイルを選んで、今のフォルダにアップロードする（Qi Drive に保存して登録する）
  async function uploadHere() {
    if (busy) return;
    const picked = await open({
      multiple: true,
      filters: [{ name: "音声", extensions: ["flac", "mp3", "m4a", "aac", "ogg", "opus", "wav", "alac"] }],
    });
    if (picked === null) return;
    const files = Array.isArray(picked) ? picked : [picked];
    setBusy(true);
    setNotice(null);
    const failed: string[] = [];
    for (const [i, file] of files.entries()) {
      setNotice(`アップロード中（${i + 1} / ${files.length}）…`);
      try {
        await uploadFile(baseUrl, path, file);
      } catch (e) {
        failed.push(`${file}：${String(e)}`);
      }
    }
    setNotice(
      failed.length === 0
        ? `${files.length} 件をアップロードしました`
        : `${files.length - failed.length} 件を保存しました。失敗：${failed.join("／")}`,
    );
    setBusy(false);
    setReload((r) => r + 1); // 新しいファイルを一覧に出すため、読み直す
  }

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
      {!baseUrl ? (
        <div className="empty">
          <div className="empty-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinejoin="round">
              <path d="M3 7h6l2 2h10v10H3z" />
            </svg>
          </div>
          <h2>接続先が未設定です</h2>
          <p>Qi Drive のフォルダは、Mujica サーバーを通して見ます。設定で接続先を入れると、ここで曲を選んで登録できます。</p>
          <button type="button" className="btn primary" onClick={onOpenSettings}>
            設定を開く
          </button>
        </div>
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

          <div className="qi-row">
            <button type="button" className="qi-button" disabled={busy} onClick={uploadHere}>
              この場所に音声をアップロード
            </button>
          </div>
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
