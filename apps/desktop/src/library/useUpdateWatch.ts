// アプリを開いたときと、開いたままなら 1 日ごとに、新しい版を確かめる（設定で止められる）。
import { useEffect } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { CHECK_EVERY_MS, loadAutoCheck, updater } from "./appUpdate";

const FIRST_CHECK_MS = 8_000; // 起動直後の読み込みと重ねない

export function useUpdateWatch(onFound: (version: string) => void) {
  useEffect(() => {
    // 開発中の画面と、ブラウザー（スマホ向け）には、入れ替える相手が無い
    if (!isTauri() || import.meta.env?.DEV) return;
    let told = ""; // 同じ版を何度も知らせない
    const run = async () => {
      if (!loadAutoCheck()) return;
      const state = await updater.check(true);
      if (state.kind !== "available" || state.version === told) return;
      told = state.version;
      onFound(state.version);
    };
    const first = window.setTimeout(() => void run(), FIRST_CHECK_MS);
    const every = window.setInterval(() => void run(), CHECK_EVERY_MS);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(every);
    };
  }, [onFound]);
}
