// 設定画面。Mujica API の接続先を入力し、接続を確認してから保存する。
// 保存した接続先は、ライブラリ・Qi Drive・取り込み状況の画面が使う。
import { useState } from "react";
import "./QiDriveBrowser.css";
import { checkHealth } from "../qiDrive/client";
import { loadBaseUrl, saveBaseUrl } from "../qiDrive/settings";

export function Settings() {
  const [saved, setSaved] = useState(loadBaseUrl()); // 今保存されている接続先
  const [draft, setDraft] = useState(saved); // 入力欄の値（保存前）
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  // 接続を確かめてから保存する（確かめられなければ保存しない）
  async function connectAndSave() {
    const value = draft.trim();
    setBusy(true);
    setMessage(null);
    try {
      await checkHealth(value);
      saveBaseUrl(value);
      setSaved(value);
      setMessage({ ok: true, text: "接続できました。接続先を保存しました。" });
    } catch (e) {
      setMessage({ ok: false, text: `接続できませんでした：${String(e)}` });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="screen qi-browser">
      <div className="card qi-settings">
        <label className="qi-label" htmlFor="settings-base-url">
          Mujica API の接続先
        </label>
        <div className="qi-row">
          <input
            id="settings-base-url"
            className="qi-input"
            value={draft}
            placeholder="http://100.x.y.z:3920"
            onChange={(e) => setDraft(e.target.value)}
          />
          <button type="button" className="qi-button" disabled={busy || !draft.trim()} onClick={connectAndSave}>
            接続確認して保存
          </button>
        </div>
        <p className="qi-message">
          {saved ? `保存中の接続先：${saved}` : "まだ接続先は保存されていません（接続先が無いときは、デモで試せます）。"}
        </p>
      </div>
      {message && (
        <p className={message.ok ? "qi-message" : "qi-error"} role="status">
          {message.text}
        </p>
      )}
    </section>
  );
}
