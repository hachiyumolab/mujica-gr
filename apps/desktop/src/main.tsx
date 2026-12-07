import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./index.css"; // デザイントークン（全画面共通の色・文字・余白）
import "./skins.css"; // スキンの印（ラテの泡・Terminal のカーソル・フォレストの木漏れ日など）
import { installNoBrowserBehavior } from "./noBrowserBehavior";
import { installAnalysisWorker } from "./player/analysisClient";
import { IS_PWA, setupPwa } from "./pwa";

installAnalysisWorker(); // 曲の分析は、画面とは別の作業場所で計算する
if (IS_PWA) setupPwa();
else installNoBrowserBehavior(); // デスクトップではブラウザー特有の動作を止める

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
