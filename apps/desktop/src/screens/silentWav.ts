// デモの再生に使う、無音の WAV を作る（8kHz・8bit・モノラル）。
// 長さは秒で指定する。実際の音は出ないが、<audio> の再生・一時停止・シークは本物と同じに動く。

// 無音の WAV の中身（バイト列）。8bit PCM の無音は 128。
export function silentWavBytes(seconds: number, sampleRate = 8000): Uint8Array {
  const frames = Math.max(1, Math.round(seconds * sampleRate));
  const dataSize = frames; // 8bit・モノラルなので 1 フレーム 1 バイト
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const text = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i += 1) view.setUint8(offset + i, s.charCodeAt(i));
  };
  text(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true); // fmt チャンクの長さ
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // モノラル
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate, true); // 1 秒あたりのバイト数（1 バイト × 1 チャンネル）
  view.setUint16(32, 1, true); // 1 フレームのバイト数
  view.setUint16(34, 8, true); // 8bit
  text(36, "data");
  view.setUint32(40, dataSize, true);
  new Uint8Array(buffer, 44).fill(128); // 8bit の無音
  return new Uint8Array(buffer);
}
