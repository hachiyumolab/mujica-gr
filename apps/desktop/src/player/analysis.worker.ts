// 曲の分析（音の大きさ・無音・拍・帯域の強さ）を、画面とは別の作業場所（Web Worker）で計算する。
// 4 分の曲で 0.1 秒を超える計算なので、画面側でするとそのあいだ音量の移り変わりと演出が固まる
import { measureAudio } from "./audioProfile";

type Request = { id: number; channels: Float32Array[]; sampleRate: number };

self.onmessage = (event: MessageEvent<Request>) => {
  const { id, channels, sampleRate } = event.data;
  try {
    self.postMessage({ id, profile: measureAudio(channels, sampleRate) });
  } catch {
    self.postMessage({ id, profile: null }); // 壊れた音源などは「分析できない」として、普通に再生する
  }
};
