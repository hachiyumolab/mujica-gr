// ゲームの中のページ（アプリの「戻る・進む」の履歴に積むもの）。
// 遊んでいる最中と結果は、ページではなく、その上に重なる一時的な画面として Game.tsx が持つ。
import type { Rule } from "./quizCore";

export type GamePage =
  | { name: "home" }
  | { name: "artists" } // アーティスト検定：アーティストを選ぶ
  | { name: "form"; artist: string | null } // 形式（イントロクイズ／曲当てクイズ）を選ぶ
  | { name: "setup"; rule: Rule; artist: string | null }; // 難易度を選ぶ

export const GAME_HOME: GamePage = { name: "home" };

// 同じページか（無いときは、ゲームのホームとみなす）
export function sameGamePage(a: GamePage | undefined, b: GamePage | undefined): boolean {
  const x = a ?? GAME_HOME;
  const y = b ?? GAME_HOME;
  if (x.name !== y.name) return false;
  if (x.name === "form" && y.name === "form") return x.artist === y.artist;
  if (x.name === "setup" && y.name === "setup") return x.rule === y.rule && x.artist === y.artist;
  return true;
}

// 1 つ上のページ（ゲームのホームには、上が無い）
export function parentOf(page: GamePage): GamePage | null {
  switch (page.name) {
    case "home":
      return null;
    case "artists":
      return GAME_HOME;
    case "form":
      return page.artist === null ? GAME_HOME : { name: "artists" };
    case "setup":
      return { name: "form", artist: page.artist };
  }
}

// 「戻る」を、ページを移る前に横取りする仕組み。
// 遊んでいる最中は「やめますか？」を出し、結果の画面では、結果を閉じて難易度の画面に戻す。
// 横取りしたら true を返す（そのときは、ページを移らない）。
let guard: (() => boolean) | null = null;

export function setBackGuard(next: (() => boolean) | null): void {
  guard = next;
}

export function runBackGuard(): boolean {
  return guard ? guard() : false;
}
