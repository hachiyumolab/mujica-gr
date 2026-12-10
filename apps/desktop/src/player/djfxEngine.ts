// Dpgk-Remix の DJ の技（つなぎのエフェクト）を、1 サンプルずつ計算するエンジン。
// アプリでは AudioWorklet（djfx.worklet.ts）の中で動き、音の検証の道具（scripts/audio-check/djfx.ts）でも同じものを使う。
// そのため、画面・Web Audio の部品・時計には頼らず、「何サンプル目か」だけで動く。
//
// 2 つの再生器（デッキ 0・1）の音が入ってきて、1 つのステレオの音を出す。
//   ・ふだん：それぞれに音量を掛けて足すだけ
//   ・技の最中：前の曲（from）と次の曲（to）に、フィルター・エコー・残響・逆回転などを掛け、効果音を足す
// 前の曲の直前の数秒は、いつも録っておく（逆回転・ブレーキ・ループ・スクラッチは、録った音を読み直して作る）。

/** 技の名前。表示名は djfxPlan.ts の TECHNIQUE_LABELS */
export type Technique =
  | "buildup" // ループロール → ライザー → ドロップ
  | "echoOut" // エコーアウト
  | "filterSwap" // フィルタースイープ ＋ ベーススワップ
  | "backspin" // バックスピン
  | "brake" // ブレーキ（テープストップ）
  | "scratch" // スクラッチ
  | "reverbWash" // リバーブウォッシュ
  | "reverse" // リバース
  | "impact"; // インパクト

/**
 * 技の時間割。時刻はすべて「切り替えの瞬間（S）」からの秒（前は負）。
 * S は、前の曲の余韻が聞こえなくなるあたり（重ねる技・刻む技では、前の曲の拍の位置）。
 */
export type FxTimeline = {
  technique: Technique;
  beat: number; // 1 拍の長さ（秒）。拍が読めないときは仮の値
  beatLocked: boolean; // 拍がそろっている（ループを拍に合わせてよい）
  fxStart: number; // 技が前の曲に掛かり始める
  fromExit: number; // 前の曲（生の音・録った音とも）が聞こえなくなる
  toEntry: number; // 次の曲が鳴り始める
  toFade: number; // 次の曲を上げきるまでの長さ
  end: number; // 残響・効果音も含めて、技が全部終わる
  spin: number; // バックスピン・ブレーキの長さ
  echoDelay: number; // エコーの間隔（バックスピンのこだま）
  grab?: number; // バックスピン・スクラッチ・リバースの素材を、本来の位置よりどれだけ前から取るか（秒）。曲が鳴り終わってから掛けるときに使う
  quick?: boolean; // 手で曲を送ったとき。長く鳴り続けるもの（こだま・「ドン」の余韻・こもった音が開く時間）を短く切り上げる
  entrance: number; // 次の曲が入る瞬間の演出の強さ（0〜1）。入る直前に膨らむ音・入った瞬間の「ドン」・こもった音が開く動き。0 なら付けない
  level: number; // 効果音・残響の強さ（0〜1）
};

/** ほかの部品から送る指示（アプリでは AudioWorklet へのメッセージ） */
export type FxCommand =
  | { type: "volume"; deck: number; value: number }
  | { type: "start"; timeline: FxTimeline; from: number; to: number; switchFrame: number }
  | { type: "cancel" };

/** エンジンから知らせること。arrival：次の曲の音が、予定より何秒遅れて届いたか（再生器の遅れを測る） */
export type FxReport = { type: "arrival"; late: number } | { type: "finished" };

const HISTORY_SECONDS = 8; // 録っておく長さ（逆回転で戻る分とループの分が収まる長さ）
const FILTER_STEP = 16; // フィルターの係数を作り直す間隔（サンプル）。毎サンプルだと重い
const LIMIT = 0.97; // これを超えそうな大きさは、すぐ下げる（技で音が急に大きくならない守り）
const LIMIT_RELEASE_SECONDS = 0.15;
const VOLUME_SECONDS = 0.01; // 音量の指示を、この時間をかけてなめらかに当てる（ぷつっと鳴らない）
const CANCEL_SECONDS = 0.05; // 途中でやめるとき、効果音や残響を消す長さ
const DECLICK_SECONDS = 0.002; // 前の曲の読み方が飛んだとき（録った音への切り替え・こする向き・無音への切り替え）に、段差をならす長さ
const ARRIVAL_THRESHOLD = 1e-4;
const ECHO_FEEDBACK = 0.58; // エコーのくり返しの標準の強さ
const ENTRANCE_OPEN_SECONDS = 1;
const QUICK_ECHO_FEEDBACK = 0.4; // 手で曲を送ったときのこだまのくり返しの強さ（弱いほど早く消える）
const QUICK_DECAY = 0.4; // 手で曲を送ったときの「ドン」の余韻の長さの倍率 // 入ってきた曲の、こもった音が開くまでの長さ
const TAIL_SECONDS = 6; // 技が終わったあと、エコー・残響の残りを鳴らす長さの上限
const TAIL_QUIET = 1e-5; // 残りがこれより小さいまま 0.1 秒続いたら、鳴らし終える // これより大きければ「音が届いた」（デコードした音は、鳴り始めればふつうこれを超える）

const clamp01 = (v: number) => (v <= 0 ? 0 : v >= 1 ? 1 : v);
const span = (t: number, from: number, to: number) => clamp01((t - from) / (to - from));
const sweep = (from: number, to: number, u: number) => from * (to / from) ** u; // 周波数を耳の感じ方どおり（倍々）に動かす
const fadeOut = (u: number) => Math.cos(clamp01(u) * Math.PI / 2);
const fadeIn = (u: number) => Math.sin(clamp01(u) * Math.PI / 2);

// 2 次のフィルター（Audio EQ Cookbook。Web Audio の BiquadFilterNode と同じ式）。左右の状態を持つ
type FilterKind = "lowpass" | "highpass" | "bandpass";
export class Biquad {
  private b0 = 1; private b1 = 0; private b2 = 0; private a1 = 0; private a2 = 0;
  private l1 = 0; private l2 = 0; private r1 = 0; private r2 = 0;
  private bypass = true;
  constructor(private readonly kind: FilterKind, private readonly rate: number) {}

  /** freq を「掛けない」側の端にすると、素通りにする（ずっと掛けると、わずかに音が変わるため） */
  set(freq: number, q = 0.707): void {
    const nyquist = this.rate / 2;
    const lowEdge = Math.min(19500, nyquist * 0.9);
    // 素通りのあいだも、端の周波数の係数を入れて内部の状態を進めておく（状態が空のまま掛け始めると、波形が跳ねて「ぷつっ」と鳴る）
    this.bypass = (this.kind === "lowpass" && freq >= lowEdge) || (this.kind === "highpass" && freq <= 21);
    if (this.bypass) freq = this.kind === "lowpass" ? lowEdge : 21;
    const w = 2 * Math.PI * Math.min(freq, nyquist * 0.95) / this.rate;
    const cos = Math.cos(w);
    const alpha = Math.sin(w) / (2 * q);
    const a0 = 1 + alpha;
    let b0: number, b1: number, b2: number;
    if (this.kind === "lowpass") { b1 = (1 - cos); b0 = b1 / 2; b2 = b0; }
    else if (this.kind === "highpass") { b1 = -(1 + cos); b0 = -b1 / 2; b2 = b0; }
    else { b0 = alpha; b1 = 0; b2 = -alpha; }
    this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0;
    this.a1 = (-2 * cos) / a0; this.a2 = (1 - alpha) / a0;
  }

  // 素通りのあいだも状態を進めておくと、掛け始めにぷつっと鳴らない
  left(x: number): number {
    const y = this.b0 * x + this.l1;
    this.l1 = this.b1 * x - this.a1 * y + this.l2;
    this.l2 = this.b2 * x - this.a2 * y;
    return this.bypass ? x : y;
  }

  right(x: number): number {
    const y = this.b0 * x + this.r1;
    this.r1 = this.b1 * x - this.a1 * y + this.r2;
    this.r2 = this.b2 * x - this.a2 * y;
    return this.bypass ? x : y;
  }

  reset(): void { this.l1 = this.l2 = this.r1 = this.r2 = 0; }
}

// 録っておく入れ物（輪になった配列）。位置は「エンジンの何サンプル目か」で数える
export class History {
  readonly left: Float32Array;
  readonly right: Float32Array;
  written = 0; // 次に書くサンプルの位置
  constructor(readonly size: number) {
    this.left = new Float32Array(size);
    this.right = new Float32Array(size);
  }

  push(frame: number, l: number, r: number): void {
    const i = frame % this.size;
    this.left[i] = l;
    this.right[i] = r;
    this.written = frame + 1;
  }

  /** 小数の位置を、前後 4 点からなめらかに読む（再生の速さを変えても、ざらつかない）。録っていない所は 0 */
  read(position: number, out: { l: number; r: number }): void {
    const base = Math.floor(position);
    if (base - 1 < this.written - this.size || base + 2 >= this.written || base < 1) {
      out.l = 0; out.r = 0;
      return;
    }
    const f = position - base;
    const at = (k: number) => ((base + k) % this.size + this.size) % this.size;
    const i0 = at(-1), i1 = at(0), i2 = at(1), i3 = at(2);
    out.l = hermite(this.left[i0], this.left[i1], this.left[i2], this.left[i3], f);
    out.r = hermite(this.right[i0], this.right[i1], this.right[i2], this.right[i3], f);
  }
}

function hermite(y0: number, y1: number, y2: number, y3: number, f: number): number {
  const c1 = 0.5 * (y2 - y0);
  const c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3;
  const c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
  return ((c3 * f + c2) * f + c1) * f + y1;
}

// エコー（ピンポン：左右に跳ねながら小さくなる）。くり返すたびに低音と高音を削って、遠ざかる感じにする
class Echo {
  private readonly l: Float32Array;
  private readonly r: Float32Array;
  private index = 0;
  private delay = 1;
  private readonly tone: Biquad;
  private readonly thin: Biquad;
  constructor(private readonly rate: number) {
    this.l = new Float32Array(Math.ceil(rate * 2.1));
    this.r = new Float32Array(Math.ceil(rate * 2.1));
    this.tone = new Biquad("lowpass", rate);
    this.thin = new Biquad("highpass", rate);
    this.tone.set(4500);
    this.thin.set(260);
  }

  setDelay(seconds: number): void {
    this.delay = Math.max(1, Math.min(this.l.length - 1, Math.round(seconds * this.rate)));
  }

  process(inL: number, inR: number, feedback: number, out: { l: number; r: number }): void {
    const size = this.l.length;
    const read = (this.index - this.delay + size) % size;
    const dl = this.l[read];
    const dr = this.r[read];
    // 左に入った音は右から返り、右は左から返る
    this.l[this.index] = this.tone.left(this.thin.left(inL + dr * feedback));
    this.r[this.index] = this.tone.right(this.thin.right(inR + dl * feedback));
    this.index = (this.index + 1) % size;
    out.l = dl;
    out.r = dr;
  }
}

// 残響（Freeverb を小さくしたもの：くし形 4 本＋全域通過 2 本）。部屋の広がりを作る
class Reverb {
  private readonly combs: { buf: Float32Array; i: number; store: number }[][];
  private readonly passes: { buf: Float32Array; i: number }[][];
  constructor(rate: number) {
    const scale = rate / 44100;
    const comb = (n: number) => ({ buf: new Float32Array(Math.round(n * scale)), i: 0, store: 0 });
    const pass = (n: number) => ({ buf: new Float32Array(Math.round(n * scale)), i: 0 });
    const combLengths = [1557, 1617, 1491, 1422];
    const passLengths = [556, 441];
    const spread = 23; // 右は少し長さを変えて、左右に広げる
    this.combs = [combLengths.map(comb), combLengths.map((n) => comb(n + spread))];
    this.passes = [passLengths.map(pass), passLengths.map((n) => pass(n + spread))];
  }

  private channel(side: 0 | 1, x: number, room: number, damp: number): number {
    let sum = 0;
    for (const c of this.combs[side]) {
      const y = c.buf[c.i];
      c.store = y * (1 - damp) + c.store * damp;
      c.buf[c.i] = x + c.store * room;
      c.i = (c.i + 1) % c.buf.length;
      sum += y;
    }
    for (const p of this.passes[side]) {
      const y = p.buf[p.i];
      p.buf[p.i] = sum + y * 0.5;
      p.i = (p.i + 1) % p.buf.length;
      sum = y - sum;
    }
    return sum;
  }

  process(inL: number, inR: number, room: number, damp: number, out: { l: number; r: number }): void {
    const x = (inL + inR) * 0.015; // くし形の足し算で大きくなる分を、先に下げておく
    out.l = this.channel(0, x, room, damp);
    out.r = this.channel(1, x, room, damp);
  }
}

// 決まった種から作る雑音（試し音声とアプリで、同じ音になるように）
class Noise {
  private s = 0x9e3779b9;
  next(): number {
    let x = this.s;
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    this.s = x >>> 0;
    return this.s / 0x80000000 - 1;
  }
}

// 技の 1 回分。始めた時刻・前後のデッキ・読み直している位置などを持つ
type Run = {
  tl: FxTimeline;
  from: number;
  to: number;
  switchFrame: number;
  readPos: number; // 録った音を読んでいる位置（逆回転・ブレーキ）
  cancelAt: number; // やめると決めた位置（-1 ならやめていない）
  arrived: boolean;
  // 前の曲の音のつなぎ目をならすための、直前の状態
  source: Mix["fromSource"];
  at: number; // 直前に読んだ録音の位置
  gain: number;
  lastL: number; lastR: number; // 直前に出した、前の曲の音
  offL: number; offR: number; // 飛んだ分。すぐ 0 へ近づける
};

/** 技の最中の、1 サンプル分の掛け方 */
type Mix = {
  fromSource: "live" | "read" | "none";
  readAt: number; // fromSource が read のとき、録った音のどこを読むか
  fromGain: number;
  fromHigh: number; // 前の曲の低音を削る（ハイパス）の周波数。20 なら掛けない
  fromLow: number; // 前の曲の高音を削る（ローパス）の周波数。20000 なら掛けない
  toGain: number;
  toHigh: number;
  toLow: number;
  echoSend: number;
  echoGain: number; // エコーの大きさ（1 が標準）
  echoFeedback: number; // エコーのくり返しの強さ（大きいほど長く残る）
  reverbSend: number;
  riser: number; // ライザーの進み具合（0〜1）。-1 なら鳴らさない
  impact: number; // インパクトが鳴ってからの秒。-1 なら鳴らさない
  impactGain: number; // インパクトの大きさ（1 が全力）
  swell: number; // インパクトの前に膨らむ「シュワァ」の大きさ（0〜1）。-1 なら鳴らさない
  snare: number; // スネアロールの、直前の 1 打からの秒。-1 なら鳴らさない
  snareGain: number; // スネアロールの大きさ（だんだん大きくする）
};

export class FxEngine {
  private readonly history: [History, History];
  private readonly volume = [0, 0];
  private readonly target = [0, 0];
  private readonly volumeStep: number;
  private run: Run | null = null;
  private limiter = 1;
  private readonly release: number;
  private readonly declick: number;
  private readonly fromHigh: Biquad; private readonly fromLow: Biquad;
  private readonly toHigh: Biquad; private readonly toLow: Biquad;
  private readonly riserBand: Biquad; private readonly impactTone: Biquad;
  private readonly crashHigh: Biquad; private readonly snareBand: Biquad;
  private readonly echo: Echo;
  private readonly reverb: Reverb;
  private readonly noise = new Noise();
  private impactPhase = 0;
  private tail = 0; // 技が終わったあとも、エコー・残響の残りを鳴らす残りのサンプル数（上限）
  private tailLevel = 1; // 残りの大きさ（技の強さ）
  private tailFeedback = ECHO_FEEDBACK; // 残りのこだまのくり返しの強さ
  private quiet = 0; // 残りが小さいまま続いているサンプル数
  private extraGain = 1; // 途中でやめたとき、効果音と残響を消していく
  private stopping = false; // 技のあとの残りを、消している最中
  private readonly mix: Mix = {
    fromSource: "live", readAt: 0, fromGain: 1, fromHigh: 20, fromLow: 20000,
    toGain: 1, toHigh: 20, toLow: 20000, echoSend: 0, echoGain: 1, echoFeedback: 0.58, reverbSend: 0, riser: -1, impact: -1, impactGain: 1, swell: -1, snare: -1, snareGain: 0,
  };
  private readonly scratch = { l: 0, r: 0 };
  private readonly wet = { l: 0, r: 0 };
  private readonly reports: FxReport[] = [];

  constructor(readonly rate: number) {
    const size = Math.ceil(rate * HISTORY_SECONDS);
    this.history = [new History(size), new History(size)];
    this.volumeStep = 1 - Math.exp(-1 / (rate * VOLUME_SECONDS));
    this.release = 1 - Math.exp(-1 / (rate * LIMIT_RELEASE_SECONDS));
    this.declick = Math.exp(-1 / (rate * DECLICK_SECONDS));
    this.fromHigh = new Biquad("highpass", rate); this.fromLow = new Biquad("lowpass", rate);
    this.toHigh = new Biquad("highpass", rate); this.toLow = new Biquad("lowpass", rate);
    this.riserBand = new Biquad("bandpass", rate); this.impactTone = new Biquad("lowpass", rate);
    this.impactTone.set(2500);
    this.crashHigh = new Biquad("highpass", rate); this.snareBand = new Biquad("bandpass", rate);
    this.crashHigh.set(3500);
    this.snareBand.set(1800, 0.8);
    this.echo = new Echo(rate);
    this.reverb = new Reverb(rate);
  }

  /** 技の最中か（残響の残りも含む） */
  get busy(): boolean { return this.run !== null || this.tail > 0; }

  /** たまった知らせを取り出す */
  takeReports(): FxReport[] { return this.reports.splice(0); }

  command(message: FxCommand, now: number): void {
    if (message.type === "volume") {
      if (message.deck === 0 || message.deck === 1) this.target[message.deck] = Math.max(0, Math.min(1, message.value));
      // 前の曲を切ったあとに、同じ再生器へ音量が指定されたら、次の曲に使い回されている。技を切り上げて、そのまま鳴らす（消したままにすると無音になる）
      const run = this.run;
      if (run && run.cancelAt < 0 && message.deck === run.from && message.value > 0 &&
          now > run.switchFrame + (Math.max(0, run.tl.fromExit, run.tl.toEntry) + 0.1) * this.rate) run.cancelAt = now;
      return;
    }
    if (message.type === "cancel") {
      if (this.run) { if (this.run.cancelAt < 0) this.run.cancelAt = now; }
      else if (this.tail > 0) this.stopping = true; // 技が終わったあとの残り（こだま・残響）も止める
      return;
    }
    // 新しい技を始める。前の技の残りがあれば、そのまま重ねず消す
    this.extraGain = 1;
    this.tail = 0;
    this.stopping = false;
    this.echo.setDelay(message.timeline.echoDelay);
    this.run = { tl: message.timeline, from: message.from, to: message.to, switchFrame: message.switchFrame,
      // 録りたての数サンプルはまだ読めないので、少し後ろから。grab があれば、その分だけ前（最後にしっかり鳴った音）から読む
      readPos: message.switchFrame - 4 - Math.round((message.timeline.grab ?? 0) * this.rate), cancelAt: -1, arrived: false,
      source: "live", at: 0, gain: 1, lastL: 0, lastR: 0, offL: 0, offR: 0 };
  }

  /**
   * 1 かたまり分を計算する。inputs[d] は デッキ d の [左, 右]（無音なら長さ 0 の配列でもよい）。
   * frame はこのかたまりの最初のサンプルが、エンジンの何サンプル目か
   */
  process(frame: number, inputs: readonly (readonly Float32Array[])[], outL: Float32Array, outR: Float32Array): void {
    const n = outL.length;
    for (let i = 0; i < n; i += 1) {
      const at = frame + i;
      let l0 = 0, r0 = 0, l1 = 0, r1 = 0;
      for (let d = 0; d < 2; d += 1) {
        this.volume[d] += (this.target[d] - this.volume[d]) * this.volumeStep;
        const channels = inputs[d] ?? [];
        const left = channels[0]?.[i] ?? 0;
        const right = (channels[1] ?? channels[0])?.[i] ?? 0;
        const l = left * this.volume[d];
        const r = right * this.volume[d];
        this.history[d].push(at, l, r);
        if (d === 0) { l0 = l; r0 = r; } else { l1 = l; r1 = r; }
      }
      let outLeft: number, outRight: number;
      if (this.run) {
        const run = this.run;
        const fromL = run.from === 0 ? l0 : l1, fromR = run.from === 0 ? r0 : r1;
        const toL = run.to === 0 ? l0 : l1, toR = run.to === 0 ? r0 : r1;
        [outLeft, outRight] = this.processRun(run, at, i, fromL, fromR, toL, toR);
      } else {
        outLeft = l0 + l1;
        outRight = r0 + r1;
        if (this.tail > 0) {
          // 技が終わったあとの、エコーと残響の残り。十分小さくなるまで鳴らし切る（途中で切るとぶつっと鳴る）
          this.echo.process(0, 0, this.tailFeedback, this.wet);
          let wl = this.wet.l, wr = this.wet.r;
          this.reverb.process(0, 0, 0.86, 0.3, this.wet);
          if (this.stopping) this.extraGain = Math.max(0, this.extraGain - 1 / (this.rate * CANCEL_SECONDS));
          wl = (wl + this.wet.l) * this.tailLevel * this.extraGain;
          wr = (wr + this.wet.r) * this.tailLevel * this.extraGain;
          outLeft += wl; outRight += wr;
          this.quiet = Math.abs(wl) + Math.abs(wr) < TAIL_QUIET ? this.quiet + 1 : 0;
          this.tail -= 1;
          if (this.quiet > this.rate * 0.1 || this.extraGain === 0) this.tail = 0;
        }
      }
      // 守りの線：大きくなりすぎる瞬間だけ、すぐ下げて、ゆっくり戻す
      const peak = Math.max(Math.abs(outLeft), Math.abs(outRight));
      this.limiter += (1 - this.limiter) * this.release;
      if (peak * this.limiter > LIMIT) this.limiter = LIMIT / peak;
      outL[i] = outLeft * this.limiter;
      outR[i] = outRight * this.limiter;
    }
  }

  private processRun(run: Run, at: number, i: number, fromL: number, fromR: number, toL: number, toR: number): [number, number] {
    const t = (at - run.switchFrame) / this.rate; // 切り替えの瞬間からの秒
    const tl = run.tl;
    const m = this.mix;
    if (i % FILTER_STEP === 0) {
      mixAt(tl, t, m, this.rate, run);
      this.fromHigh.set(m.fromHigh); this.fromLow.set(m.fromLow);
      this.toHigh.set(m.toHigh); this.toLow.set(m.toLow);
      if (m.riser >= 0) this.riserBand.set(sweep(300, 9000, m.riser), 1);
    } else if (PER_SAMPLE.has(tl.technique) && t >= tl.fxStart - 0.01 && t < 0.05) {
      mixAt(tl, t, m, this.rate, run); // 読む位置は、1 サンプルずつ決める
    }
    spin(tl, t, m, run);
    // 次の曲が届いた時刻を測る（再生器の遅れの分を、次からの時間割に足すため）
    if (!run.arrived && t >= tl.toEntry - 0.1) {
      if (Math.abs(toL) > ARRIVAL_THRESHOLD || Math.abs(toR) > ARRIVAL_THRESHOLD) {
        run.arrived = true;
        const late = t - tl.toEntry;
        if (late < 0.3) this.reports.push({ type: "arrival", late });
      } else if (t > tl.toEntry + 0.3) run.arrived = true;
    }
    // 前の曲：生の音か、録った音を読み直した音
    let fl = 0, fr = 0;
    if (m.fromSource === "live") { fl = fromL; fr = fromR; }
    else if (m.fromSource === "read") {
      this.history[run.from].read(m.readAt, this.scratch);
      fl = this.scratch.l; fr = this.scratch.r;
    }
    fl = this.fromLow.left(this.fromHigh.left(fl));
    fr = this.fromLow.right(this.fromHigh.right(fr));
    const tl2 = this.toLow.left(this.toHigh.left(toL));
    const tr2 = this.toLow.right(this.toHigh.right(toR));
    // 前の曲の読み方が飛んだら、飛んだ分を足してから短く消す（段差のまま出すと「ぷつっ」と鳴る）
    let al = fl * m.fromGain, ar = fr * m.fromGain;
    if (m.fromSource !== run.source || (m.fromSource === "read" && Math.abs(m.readAt - run.at) > 8) || Math.abs(m.fromGain - run.gain) > 0.1) {
      run.offL = run.lastL - al;
      run.offR = run.lastR - ar;
    }
    run.source = m.fromSource; run.at = m.readAt; run.gain = m.fromGain;
    al += run.offL; ar += run.offR;
    run.offL *= this.declick; run.offR *= this.declick;
    run.lastL = al; run.lastR = ar;
    let outLeft = al + tl2 * m.toGain;
    let outRight = ar + tr2 * m.toGain;

    // やめると決めたら、効果音・残響を短く消し、2 つのデッキはふつうの鳴り方へ戻す
    if (run.cancelAt >= 0) {
      const u = (at - run.cancelAt) / (this.rate * CANCEL_SECONDS);
      this.extraGain = Math.max(0, 1 - u);
      if (u >= 1) {
        this.finish(false);
        return [fromL + toL, fromR + toR];
      }
      outLeft = outLeft * (1 - u) + (fromL + toL) * u;
      outRight = outRight * (1 - u) + (fromR + toR) * u;
    }

    // エコーと残響（前の曲の音を送る）
    const level = tl.level * this.extraGain;
    this.echo.process(fl * m.echoSend, fr * m.echoSend, m.echoFeedback, this.wet);
    // 次の曲が入ったら、エコーを少し引っ込める（エコーアウトは、こだまを次の曲の入りの上に残したいので、ほとんど引っ込めない）
    const duck = 1 - (tl.technique === "echoOut" ? 0.1 : 0.35) * clamp01(m.toGain);
    outLeft += this.wet.l * level * duck * m.echoGain; outRight += this.wet.r * level * duck * m.echoGain;
    let impactSend = 0;
    // 効果音：ライザー（シュゥゥ〜と上り詰める）とインパクト（ドォン）
    let fxl = 0, fxr = 0;
    const loud = this.target[run.to] * level; // 次の曲の音量に合わせる
    if (m.riser >= 0) {
      const g = m.riser * m.riser * 0.65 * loud;
      fxl += this.riserBand.left(this.noise.next()) * g;
      fxr += this.riserBand.right(this.noise.next()) * g;
    }
    if (m.snare >= 0) {
      // スネアロール：短い雑音の打音を、だんだん細かく、大きく
      const hit = this.snareBand.left(this.noise.next()) * Math.exp(-m.snare / 0.045) * 0.9 * m.snareGain * loud;
      fxl += hit;
      fxr += hit;
    }
    if (m.swell >= 0) {
      // 逆再生のシンバルのように「シュワァ」と膨らむ（左右で別の雑音にして広げる）
      const g = m.swell * m.swell * m.swell * 0.5 * loud;
      fxl += this.crashHigh.left(this.noise.next()) * g;
      fxr += this.crashHigh.right(this.noise.next()) * g;
    }
    if (m.impact >= 0) {
      // ドォン：音程が急に下がる低い音＋「バスッ」という打撃＋シャーンと残るシンバル
      const s = m.impact;
      const freq = 40 + 120 * Math.exp(-s / 0.06);
      this.impactPhase += 2 * Math.PI * freq / this.rate;
      const k = tl.quick ? QUICK_DECAY : 1; // 手で曲を送ったときは、余韻を短くする
      const sub = Math.sin(this.impactPhase) * Math.exp(-s / (0.9 * k)) * 1.1;
      const punch = this.impactTone.left(this.noise.next()) * Math.exp(-s / 0.05) * 0.8;
      const crash = Math.exp(-s / (0.8 * k)) * 0.3;
      const power = loud * m.impactGain;
      fxl += (sub + punch + this.crashHigh.left(this.noise.next()) * crash) * power;
      fxr += (sub + punch + this.crashHigh.right(this.noise.next()) * crash) * power;
      impactSend = Math.exp(-s / (0.4 * k)) * 0.9 * m.impactGain;
    } else {
      this.impactPhase = 0; // 次の「ドン」は、いつも同じ位相から始める（始まりでぷちっと鳴らない）
    }
    this.reverb.process(fl * m.reverbSend + fxl * impactSend, fr * m.reverbSend + fxr * impactSend, 0.86, 0.3, this.wet);
    outLeft += this.wet.l * level + fxl;
    outRight += this.wet.r * level + fxr;

    if (t >= tl.end && run.cancelAt < 0) this.finish(true);
    return [outLeft, outRight];
  }

  private finish(natural: boolean): void {
    const run = this.run;
    this.run = null;
    if (!run) return;
    // 前の曲は、技が終わったら鳴らさない（再生器を止めるまでのすき間に、生の音が漏れないように）
    if (natural) this.target[run.from] = 0;
    this.tail = natural ? Math.round(this.rate * TAIL_SECONDS) : 0;
    this.tailLevel = run.tl.level;
    this.tailFeedback = this.mix.echoFeedback;
    this.quiet = 0;
    for (const f of [this.fromHigh, this.fromLow, this.toHigh, this.toLow]) f.set(f === this.fromLow || f === this.toLow ? 20000 : 20);
    this.reports.push({ type: "finished" });
  }
}

// ---- 技ごとの掛け方（t は切り替えの瞬間からの秒） ----

function reset(m: Mix): void {
  m.fromSource = "live"; m.fromGain = 1; m.fromHigh = 20; m.fromLow = 20000;
  m.toGain = 1; m.toHigh = 20; m.toLow = 20000;
  m.echoSend = 0; m.echoGain = 1; m.echoFeedback = ECHO_FEEDBACK; m.reverbSend = 0; m.riser = -1; m.impact = -1; m.impactGain = 1; m.swell = -1; m.snare = -1; m.snareGain = 0;
}

// 次の曲の上げ方（toEntry から toFade かけて上げる。それより前は鳴らさない）
function enterTo(tl: FxTimeline, t: number, m: Mix): void {
  m.toGain = t < tl.toEntry ? 0 : tl.toFade <= 0.02 ? 1 : fadeIn((t - tl.toEntry) / tl.toFade);
}

// 前の曲を、切り替えの瞬間に短く切る（ぷつっと鳴らない長さ）
function cutFrom(tl: FxTimeline, t: number, m: Mix): void {
  if (t >= 0) m.fromGain = fadeOut(span(t, 0, Math.max(0.008, tl.fromExit)));
}

// 1 サンプルずつ掛け方を決める技（録った音を読む位置が、式で決まる）
const PER_SAMPLE = new Set<Technique>(["scratch", "reverse", "buildup"]);

/** t の時点の掛け方を決める */
function mixAt(tl: FxTimeline, t: number, m: Mix, rate: number, run: { readPos: number; switchFrame: number }): void {
  reset(m);
  enterTo(tl, t, m);
  const b = tl.beat;
  switch (tl.technique) {
    case "filterSwap": {
      // 次の曲は低音を抜いて入れ、切り替えの瞬間に低音を入れ替える（2 曲の低音がぶつからない）
      const into = span(t, tl.toEntry, 0);
      m.toGain = t < tl.toEntry ? 0 : t < 0 ? fadeIn(into) * 0.9 : 0.9 + 0.1 * span(t, 0, b);
      m.toHigh = t < 0 ? 240 : sweep(240, 20, span(t, 0, b));
      m.fromHigh = t < 0 ? 20 : sweep(20, 380, span(t, 0, b));
      m.fromLow = t < 0 ? sweep(20000, 7000, into) : sweep(7000, 500, span(t, 0, tl.fromExit));
      m.fromGain = t < 0 ? 1 : fadeOut(span(t, 0, tl.fromExit));
      break;
    }
    case "reverbWash": {
      // 前の曲を残響に溶かし、次の曲をこもった音から明るくしながら上げる
      m.reverbSend = t < tl.fxStart ? 0 : t < tl.fromExit ? span(t, tl.fxStart, 0) : 0;
      m.fromLow = sweep(20000, 2500, span(t, tl.fxStart, 0));
      m.fromGain = fadeOut(span(t, tl.fxStart + (0 - tl.fxStart) * 0.6, tl.fromExit));
      m.toLow = t < tl.toEntry ? 800 : sweep(800, 20000, span(t, tl.toEntry, tl.toEntry + tl.toFade));
      break;
    }
    case "echoOut": {
      // 最後の言葉や音を、こだまさせて消す。切り替えの瞬間に前の曲をすぱっと切り、こだまだけを次の曲の入りの上に残す
      m.echoSend = t >= tl.fxStart && t < tl.fromExit ? 1 : 0;
      m.echoGain = 1.8;
      m.echoFeedback = tl.quick ? QUICK_ECHO_FEEDBACK : 0.7;
      cutFrom(tl, t, m);
      break;
    }
    case "backspin":
    case "brake": {
      // 切り替えの瞬間から、録った音を読み直す（バックスピンは逆向きに速く、ブレーキはだんだん遅く）
      if (t >= 0 && t < tl.spin) {
        m.fromSource = "read";
        m.readAt = run.readPos;
        const u = t / tl.spin;
        m.fromGain = u < 0.75 ? 1 : fadeOut((u - 0.75) / 0.25);
        m.fromLow = sweep(20000, tl.technique === "brake" ? 1200 : 3500, tl.technique === "brake" ? u * u : u);
        if (tl.technique === "backspin") m.echoSend = 0.35;
      } else if (t >= tl.spin) {
        m.fromSource = "none";
        m.fromGain = 0;
      }
      break;
    }
    case "scratch": {
      // 切り替えの直前の短い音を、前後にこする（キュッキュッ）。引くときは少し小さく
      if (t >= tl.fxStart && t < 0) {
        const period = tl.beatLocked ? b / 2 : 0.2;
        const amount = Math.min(period * 0.9, 0.16);
        const since = t - tl.fxStart;
        const phase = (since / period) % 1;
        const x = amount * (1 - Math.cos(2 * Math.PI * phase)) / 2;
        m.fromSource = "read";
        m.readAt = run.switchFrame + (tl.fxStart - (tl.grab ?? 0) - amount) * rate + x * rate;
        const forward = Math.sin(2 * Math.PI * phase) >= 0;
        m.fromGain = forward ? 1.4 : 0.9; // 曲が鳴り終わった静けさの中でこするので、原曲より少し持ち上げる
      } else if (t >= 0) {
        m.fromSource = "none";
        m.fromGain = 0;
      }
      break;
    }
    case "reverse": {
      // 切り替えの直前の一瞬を、逆向きに鳴らす（シュルッ）
      if (t >= tl.fxStart && t < 0) {
        m.fromSource = "read";
        const begin = run.switchFrame + (tl.fxStart - (tl.grab ?? 0)) * rate;
        m.readAt = begin - (t - tl.fxStart) * rate;
        m.fromGain = 0.9 + 0.4 * span(t, tl.fxStart, 0); // 静けさの中で鳴るので、原曲より少し持ち上げる
      } else if (t >= 0) {
        m.fromSource = "none";
        m.fromGain = 0;
      }
      break;
    }
    case "buildup": {
      // 助走（10〜15 秒）：低音を削りながらライザーを上げ、最後の 4 小節はスネアロール、最後の 2 小節はループをどんどん細かく刻む。
      // ドロップの直前に一瞬の無音（溜め）を入れて、切り替えの瞬間にドロップ
      const gap = tl.beatLocked ? Math.min(b / 4, 0.15) : 0.12;
      if (t >= -gap && t < 0) {
        m.fromSource = "none";
        m.fromGain = 0;
      } else if (t >= tl.fxStart && t < 0) {
        m.riser = span(t, tl.fxStart, 0);
        m.fromHigh = sweep(20, 1400, m.riser);
        if (tl.beatLocked && t >= -16 * b) {
          const rolls: [number, number][] = [[-16 * b, b], [-8 * b, b / 2], [-4 * b, b / 4], [-2 * b, b / 8]];
          let begin = rolls[0][0], period = rolls[0][1];
          for (const [from, length] of rolls) if (t >= from) { begin = from; period = length; }
          m.snare = (t - begin) % period;
          m.snareGain = 0.3 + 0.7 * span(t, -16 * b, 0);
        }
        if (tl.beatLocked && t >= -8 * b) {
          const steps: [number, number][] = [[-8 * b, b], [-4 * b, b / 2], [-2 * b, b / 4], [-b, b / 8]];
          let begin = steps[0][0], size = steps[0][1];
          for (const [from, length] of steps) if (t >= from) { begin = from; size = length; }
          m.fromSource = "read";
          // ループは、その段に入る直前の 1 区切り分（まだ録っていない先の音は読めないため）
          m.readAt = run.switchFrame + (begin - size) * rate + (((t - begin) % size) * rate);
        }
      }
      if (t >= 0) {
        cutFrom(tl, t, m);
        if (t < 3) m.impact = t;
      }
      break;
    }
    case "impact": {
      // 前の曲をこもらせて消しながら「シュワァ」と膨らませ、一瞬の無音のあと、次の曲とドォン
      if (t >= tl.fxStart && t < tl.fromExit) {
        const u = span(t, tl.fxStart, tl.fromExit);
        m.fromLow = sweep(20000, 700, u);
        m.fromGain = fadeOut(u);
        m.swell = u;
      } else if (t >= tl.fromExit) m.fromGain = 0;
      if (t >= 0 && t < 3) m.impact = t;
      break;
    }
  }
  if (t >= tl.fromExit && m.fromSource === "live" && tl.technique !== "filterSwap" && tl.technique !== "reverbWash") m.fromGain = 0;
  // 次の曲が入ってくる側の演出。前の曲にだけ効果が掛かって、次の曲が途中からいきなり始まるように聞こえないようにする：
  // 入る直前に「シュワァ」と膨らみ、入った瞬間に軽い「ドン」。入ったあとは、こもった音が約 1 秒で明るく開く
  if (tl.entrance > 0) {
    const e = tl.entrance;
    const lead = Math.max(0.2, Math.min(0.6, b));
    if (t >= tl.toEntry - lead && t < tl.toEntry) m.swell = Math.max(m.swell, span(t, tl.toEntry - lead, tl.toEntry) * e);
    if (t >= tl.toEntry && t < tl.toEntry + (tl.quick ? 1.5 : 3)) { m.impact = t - tl.toEntry; m.impactGain = 0.6 * e; }
    m.toLow = t < tl.toEntry ? 1200 : sweep(1200, 20000, span(t, tl.toEntry, tl.toEntry + (tl.quick ? ENTRANCE_OPEN_SECONDS / 2 : ENTRANCE_OPEN_SECONDS)));
  }
}

// バックスピン・ブレーキで、録った音を読む位置を 1 サンプル分進める
function spin(tl: FxTimeline, t: number, m: Mix, run: { readPos: number }): void {
  if ((tl.technique !== "backspin" && tl.technique !== "brake") || t < 0 || t >= tl.spin) return;
  const u = t / tl.spin;
  // バックスピン：逆向きに一気に速く回して止まる。ブレーキ：1 倍からだんだん遅くなって止まる
  const speed = tl.technique === "backspin" ? -4 * Math.sin(Math.PI * u) ** 0.8 : (1 - u) ** 1.5;
  run.readPos += speed;
  m.readAt = run.readPos;
}
