// クイズの出題中かどうか（Game.tsx が <html data-game-play> を付けている間）。
// 出題中は、メインのプレーヤーのキー操作や OS のメディアキーを止める。
// 裏の曲が鳴り出して問題の音と重なったり、再生画面が開いてゲームが隠れたりしないようにするため。
export function isGamePlaying(): boolean {
  return typeof document !== "undefined" && !!document.documentElement.dataset.gamePlay;
}
