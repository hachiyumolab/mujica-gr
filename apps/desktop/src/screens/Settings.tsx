import { useState } from "react";
import type { FormEvent } from "react";
import { checkServer, listFiles, messageFor, serverAddress } from "../mujica";

type Props = {
  url: string;
  demo: boolean;
  onSave: (url: string) => void;
  onDemo: () => void;
};

export function Settings({ url, demo, onSave, onDemo }: Props) {
  const [draft, setDraft] = useState(url);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; message: string }>();
  const [driveStatus, setDriveStatus] = useState<{ ok: boolean; message: string }>();
  const [verified, setVerified] = useState<string>();

  async function testConnection() {
    setBusy(true);
    setStatus(undefined);
    setDriveStatus(undefined);
    setVerified(undefined);
    try {
      const address = serverAddress(draft);
      const version = await checkServer(address);
      setVerified(address);
      setStatus({ ok: true, message: `接続できました（Mujica v${version}）。` });
      try {
        await listFiles(address, "", true);
        setDriveStatus({ ok: true, message: "Qi Driveのフォルダ一覧も取得できました。" });
      } catch (error) {
        // MujicaとQi Driveのうち、どちらに接続できないかを画面で伝える。
        setDriveStatus({ ok: false, message: `Qi Driveの一覧を取得できません。 ${messageFor(error)}` });
      }
    } catch (error) {
      setStatus({ ok: false, message: messageFor(error) });
    } finally {
      setBusy(false);
    }
  }

  function save(event: FormEvent) {
    event.preventDefault();
    if (verified && !busy) onSave(verified);
  }

  return (
    <section className="screen settings-screen">
      <form className="card settings-card" onSubmit={save}>
        <label htmlFor="server-url">MujicaサーバーのURL</label>
        <input
          id="server-url"
          type="url"
          value={draft}
          disabled={busy}
          autoCapitalize="none"
          spellCheck={false}
          aria-describedby="server-help"
          placeholder="http://100.x.x.x:3920"
          onChange={(event) => {
            setDraft(event.target.value);
            setVerified(undefined);
            setStatus(undefined);
            setDriveStatus(undefined);
          }}
        />
        <small id="server-help">Tailscaleで接続できるMujicaサーバーのアドレス。Qi Driveの閲覧にも使います。</small>
        {busy && <p className="muted" role="status">接続を確認中…</p>}
        {status && (
          <p className={status.ok ? "connection-ok" : "error"} role={status.ok ? "status" : "alert"}>
            {status.message}
          </p>
        )}
        {driveStatus && (
          <p className={driveStatus.ok ? "connection-ok" : "error"} role={driveStatus.ok ? "status" : "alert"}>
            {driveStatus.message}
          </p>
        )}
        <div className="settings-actions">
          <button className="secondary-button" type="button" disabled={busy || !draft.trim()} onClick={() => void testConnection()}>
            接続テスト
          </button>
          <button className="primary-button" type="submit" disabled={busy || !verified}>保存して接続</button>
        </div>
      </form>

      <div className="card settings-card">
        <strong>デモモード</strong>
        <small>サーバーなしで、サンプル曲の登録や再生を試せます。</small>
        <div className="settings-actions">
          <button className="secondary-button" type="button" disabled={demo} onClick={onDemo}>
            {demo ? "デモモードを使用中" : "デモモードで開く"}
          </button>
        </div>
      </div>
    </section>
  );
}
