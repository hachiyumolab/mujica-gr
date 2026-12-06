// AudioWorklet（音の専用の作業場所）で動く、DJ の技のエンジンの入れ物。
// 2 つの再生器の音（入力 0・1）を受けて、djfxEngine.ts で計算した 1 つのステレオの音を出す。
// 画面側（djfxGraph.ts）とは、port のメッセージだけでやりとりする。
import { FxEngine, type FxCommand } from "./djfxEngine";

// AudioWorklet の中だけにある名前（TypeScript の標準の型には無いので、ここで宣言する）
declare const sampleRate: number;
declare const currentFrame: number;
declare function registerProcessor(name: string, processor: new () => object): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

class DjFxProcessor extends AudioWorkletProcessor {
  private readonly engine = new FxEngine(sampleRate);

  constructor() {
    super();
    this.port.onmessage = (event: MessageEvent<FxCommand>) => this.engine.command(event.data, currentFrame);
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const output = outputs[0];
    const left = output[0];
    if (!left) return true;
    const right = output[1] ?? left;
    this.engine.process(currentFrame, inputs, left, right);
    for (const report of this.engine.takeReports()) this.port.postMessage(report);
    return true; // 入力が無いあいだも、残響を鳴らし終えるまで動かし続ける
  }
}

registerProcessor("mujica-djfx", DjFxProcessor);
