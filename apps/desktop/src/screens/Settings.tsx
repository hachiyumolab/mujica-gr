// 設定画面。
// ・サーバーの接続先：Mujica API の URL を入力し、接続を確認してから保存する（ライブラリ・Qi Drive・取り込み状況が使う）
// ・表示：テーマ（OS に合わせる／ライト／ダーク）を選ぶ
// ・キーボード操作の一覧と、アプリのバージョン
import { useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import "./Settings.css";
import type { ThemePref } from "../App";
import { checkHealth } from "../qiDrive/client";
import { loadBaseUrl, saveBaseUrl } from "../qiDrive/settings";

// テーマの選び方の表示名
const THEMES: { key: ThemePref; label: string }[] = [
  { key: "system", label: "OS に合わせる" },
  { key: "light", label: "ライト" },
  { key: "dark", label: "ダーク" },
];

// キーボード操作の一覧（PlayerContext・Library・TrackMenu で受け付けているもの）
const SHORTCUTS: { keys: string[]; label: string }[] = [
  { keys: ["スペース"], label: "再生／一時停止" },
  { keys: ["←", "→"], label: "5 秒戻る／進む" },
  { keys: ["⌘←", "⌘→"], label: "前の曲／次の曲" },
  { keys: ["/", "⌘F"], label: "検索欄へ移る" },
  { keys: ["⌘クリック"], label: "曲を選ぶ／選ぶのをやめる（まとめて操作できる）" },
  { keys: ["Shift クリック"], label: "前に選んだ曲から、ここまでをまとめて選ぶ" },
  { keys: ["Esc"], label: "メニューやキューの一覧を閉じる・選択を外す" },
];

type Props = {
  themePref: ThemePref;
  onChooseTheme: (pref: ThemePref) => void;
};

export function Settings({ themePref, onChooseTheme }: Props) {
  const [saved, setSaved] = useState(loadBaseUrl()); // 今保存されている接続先
  const [draft, setDraft] = useState(saved); // 入力欄の値（保存前）
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [version, setVersion] = useState<string | null>(null); // アプリのバージョン（Tauri の外では分からない）

  // アプリのバージョンを読む
  useEffect(() => {
    getVersion()
      .then(setVersion)
      .catch(() => setVersion(null));
  }, []);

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

      {/* ===== 表示 ===== */}
      <div className="card set-card">
        <div className="set-head">
          <h2>表示</h2>
          <p>画面の明るさを選べます。上部の ☀／🌙 のボタンでも切り替えられます。</p>
        </div>
        <div className="seg" role="radiogroup" aria-label="テーマ">
          {THEMES.map((t) => (
            <button
              key={t.key}
              type="button"
              role="radio"
              aria-checked={themePref === t.key}
              className={themePref === t.key ? "on" : ""}
              onClick={() => onChooseTheme(t.key)}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* ===== キーボード操作 ===== */}
      <div className="card set-card">
        <div className="set-head">
          <h2>キーボード操作</h2>
          <p>文字を入力している欄の外で使えます。Windows では ⌘ の代わりに Ctrl を使います。</p>
        </div>
        <dl className="set-keys">
          {SHORTCUTS.map((k) => (
            <div key={k.label} className="set-key-row">
              <dt>
                {k.keys.map((key) => (
                  <kbd key={key}>{key}</kbd>
                ))}
              </dt>
              <dd>{k.label}</dd>
            </div>
          ))}
        </dl>
      </div>

      {/* ===== このアプリについて ===== */}
      <div className="card set-card set-about">
        <span className="set-about-name">Mujic@ GR</span>
        <span className="set-about-ver">{version ? `バージョン ${version}` : "バージョン不明（ブラウザで表示中）"}</span>
      </div>
    </section>
  );
}
