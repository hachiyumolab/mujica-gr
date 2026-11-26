// 画面の移動の入れ物。どの画面からでも、アルバム・アーティスト・設定などへ移れるようにする。
// 履歴（戻る／進む）は App が持ち、ここでは移るための関数だけを配る。
import { createContext, useContext } from "react";
import type { SettingsSection, View } from "../screens/nav";

export type Nav = {
  view: View; // 今の画面
  entryId: number; // 今の画面の履歴の印（画面ごとに覚えておくもの：描いた行数など）
  navigate: (view: View) => void; // 新しい画面へ（履歴に積む）
  openAlbum: (key: string, revealId?: string) => void; // アルバムの画面へ（revealId の曲の行を光らせる）
  openArtist: (name: string) => void;
  openSettings: (section: SettingsSection) => void;
  reveal: { id: string; n: number } | null; // この曲の行を見せてほしい（同じ曲を続けて頼んでも伝わるよう、毎回 n を変える）
};

export const NavContext = createContext<Nav | null>(null);

export function useNav(): Nav {
  const nav = useContext(NavContext);
  if (!nav) throw new Error("useNav は NavContext の中で使ってください");
  return nav;
}
