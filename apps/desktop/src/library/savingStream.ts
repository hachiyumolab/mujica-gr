// サーバーから、小さくした音声を流す URL か（通信を節約している再生）。
// 波形の計測（裏の作業員も読み込む）からも使うので、ほかの部品を読み込まない小さなファイルにしている
export function isSavingStream(src: string): boolean {
  return /\/api\/v1\/library\/tracks\/[^/?#]+\/audio\?quality=(standard|saver)$/.test(src);
}
