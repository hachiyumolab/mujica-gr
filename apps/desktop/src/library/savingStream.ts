// サーバーから、小さくした音声を流す URL か（通信を節約している再生）。
// 波形の計測（裏の作業員も読み込む）からも使うので、ほかの部品を読み込まない小さなファイルにしている
export function isSavingStream(src: string): boolean {
  return /\/api\/v1\/library\/tracks\/[^/?#]+\/audio\?quality=(standard|saver)$/.test(src);
}

// 光の演出のために計測する音声の URL。節約の再生では、いちばん小さい「省容量」を取って、追加の通信を抑える。
// 末尾の for=effects は、再生の URL と別の計測結果として覚えるための印（サーバーは読み飛ばす）。
// これで、音量をそろえる機能と曲のつなぎは、節約の再生では今までどおり休む
export function effectSource(src: string): string {
  return isSavingStream(src) ? src.replace(/quality=(standard|saver)$/, "quality=saver&for=effects") : src;
}
