// 設定の「一般」：アプリの更新。手で確かめる・自動で確かめるかを選ぶ・見つかった版を入れる。
import { useId, useState } from "react";
import { loadAutoCheck, saveAutoCheck, updater, useUpdateState } from "../library/appUpdate";
import { t } from "../i18n";

export function UpdateSettings({ version }: { version: string }) {
  const state = useUpdateState();
  const [auto, setAuto] = useState(loadAutoCheck);
  const id = useId();
  const busy = state.kind === "checking" || state.kind === "installing";
  const status = state.kind === "checking" ? t("update.checking")
    : state.kind === "latest" ? t("update.latest")
    : state.kind === "available" ? t("update.available", { version: state.version })
    : state.kind === "installing" ? (state.percent === null ? t("update.installing") : t("update.progress", { percent: state.percent }))
    : state.kind === "error" ? t("update.failed", { error: state.message })
    : "";

  return (
    <section className="set-section">
      <h2>{t("update.title")}</h2>
      <p className="set-note">{t("update.current", { version })}</p>
      <div className="set-row">
        <button type="button" className="btn" disabled={busy} onClick={() => void updater.check()}>
          {t("update.check")}
        </button>
        {state.kind === "available" && (
          <button type="button" className="btn" onClick={() => void updater.install()}>
            {t("update.install")}
          </button>
        )}
        <span className="set-note" role="status">{status}</span>
      </div>
      {state.kind === "available" && <p className="set-note">{t("update.restartNote")}</p>}
      <div className="set-pref-list">
        <label className="set-pref-row set-switch">
          <span className="set-switch-copy">
            <span className="set-label" id={id}>{t("update.auto")}</span>
            <span className="set-switch-description" id={`${id}-description`}>{t("update.autoDesc")}</span>
          </span>
          <span className="set-switch-control">
            <input type="checkbox" role="switch" checked={auto} aria-labelledby={id} aria-describedby={`${id}-description`}
              onChange={(e) => {
                setAuto(e.currentTarget.checked);
                saveAutoCheck(e.currentTarget.checked);
              }} />
            <span aria-hidden="true" className="set-switch-track" />
          </span>
        </label>
      </div>
    </section>
  );
}
