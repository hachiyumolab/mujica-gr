// 標準スキンの D.P.G.K.モード：演出の色（--dopa-1〜3）を、再生中のジャケットの色にする。
// 曲が替わると、前の曲の色から次の曲の色へ、TINT_MS かけてにじむように移る（index.css の @property と transition）。
// 色は <html> の style に入れ、標準でない・オフ・曲が無い・色を測れないときは外す（スキンの色へ、同じようににじんで戻る）。
import { useEffect, useState } from "react";
import { loadArtworkPalette } from "./player/artworkPalette";

export const TINT_MS = 2400; // index.css の transition と同じ長さ
const NAMES = ["--dopa-1", "--dopa-2", "--dopa-3"] as const;

type Look = { theme: string; dark: boolean };
const readLook = (): Look => ({
  theme: document.documentElement.dataset.theme ?? "standard",
  dark: document.documentElement.dataset.tone === "dark",
});

function clear() {
  for (const name of NAMES) document.documentElement.style.removeProperty(name);
}

/** active：D.P.G.K.モードが効いているか。art：再生中の曲のジャケットの URL */
export function useArtworkTint(active: boolean, art: string | null) {
  const [look, setLook] = useState(readLook);
  useEffect(() => {
    const refresh = () => setLook((before) => {
      const now = readLook();
      return now.theme === before.theme && now.dark === before.dark ? before : now;
    });
    const watch = new MutationObserver(refresh);
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-tone"] });
    // 起動したとき、スキンは最初の描画のあとで付く（App の useLayoutEffect）。最初の描画では、まだ付いていないので「標準」と読んでしまい、
    // 見張りを置くのは付けたあとなので、その変化も見逃す。見張りを置いた直後に、もう一度読み直す
    refresh();
    return () => {
      watch.disconnect();
      clear();
    };
  }, []);
  useEffect(() => {
    if (!active || look.theme !== "standard" || !art) {
      clear();
      return;
    }
    let live = true;
    void loadArtworkPalette(art, look.dark).then((palette) => {
      if (!live) return;
      if (!palette) {
        clear();
        return;
      }
      // 曲が替わっても、いったん外さずに上書きする（前の曲の色から、直接にじんで移るように）
      palette.forEach((color, i) => document.documentElement.style.setProperty(NAMES[i], color));
    });
    return () => {
      live = false;
    };
  }, [active, look, art]);
}
