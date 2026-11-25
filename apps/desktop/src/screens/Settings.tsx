// 設定画面。Mujica API の接続先を入力し、接続を確認してから保存する。
// 保存した接続先は、ライブラリ・Qi Drive・取り込み状況の画面が使う。
import { useState } from "react";
import "./Settings.css";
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
      setMessage({ ok: true, text: "接続できました。この接続先を保存しました。" });
    } catch (e) {
      setMessage({ ok: false, text: `接続できませんでした：${String(e)}` });
    } finally {
      setBusy(false);
    }
  }

  // 保存した接続先を消して、デモに戻す
  function forget() {
    saveBaseUrl("");
    setSaved("");
    setDraft("");
    setMessage({ ok: true, text: "接続先を消しました。サーバーを使わないデモで動きます。" });
  }

  return (
    <section className="screen settings">
      <div className="card set-card">
        <div className="set-head">
          <h2>サーバーの接続先</h2>
          <p>Mujica API の URL です。ライブラリ・Qi Drive・取り込み状況は、この接続先を使います。</p>
        </div>

        {/* 今の状態 */}
        <div className="set-status">
          <span className={saved ? "conn-dot on" : "conn-dot"} aria-hidden="true" />
          {saved ? (
            <span>
              保存中の接続先：<code>{saved}</code>
            </span>
          ) : (
            <span>まだ保存されていません。接続先が無いあいだは、デモの曲で試せます。</span>
          )}
        </div>

        <form
          className="set-form"
          onSubmit={(e) => {
            e.preventDefault();
            void connectAndSave();
          }}
        >
          <label className="set-label" htmlFor="settings-base-url">
            URL
          </label>
          <div className="set-row">
            <input
              id="settings-base-url"
              className="set-input"
              value={draft}
              placeholder="http://100.x.y.z:3920"
              spellCheck={false}
              autoComplete="off"
              onChange={(e) => setDraft(e.target.value)}
            />
            <button type="submit" className="btn primary" disabled={busy || !draft.trim() || draft.trim() === saved}>
              {busy ? "確認中…" : "接続を確認して保存"}
            </button>
          </div>
          {message && (
            <p className={message.ok ? "set-msg ok" : "set-msg ng"} role="status">
              {message.text}
            </p>
          )}
        </form>

        {saved && (
          <div className="set-foot">
            <button type="button" className="link" onClick={forget}>
              接続先を消してデモに戻す
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
