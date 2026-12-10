// 通信が遅い・途切れたときに、止まったままの再生を立て直すための判断（画面や音声には触らない）。
// 音声の読み込みが途中で止まると、再生器は「待っている」状態のまま、自分からは読み込み直さない。
// 曲送りの直後なら 0:00 のまま、位置を動かせばその位置のまま、音が出なくなる。
// そこで「鳴らしているはずなのに、再生位置が進まない」ことを数えて、読み込み直す時期を決める。

// 進まないまま、この秒数たったら読み込み直す。読み込み直しても進まなければ、待つ時間を倍に延ばす（上限あり）
export const STALL_SEC = 6;
const MAX_STALL_SEC = 48;

export type StallState = {
  key: string; // どの曲を見ているか（音源の URL）
  time: number; // 最後に見た再生位置（秒）
  since: number; // その位置になった時刻（ミリ秒）
  tries: number; // この位置で読み込み直した回数
};

export type StallSample = {
  key: string; // 今の曲の音源の URL
  time: number; // 今の再生位置（秒）
  now: number; // 今の時刻（ミリ秒）
  active: boolean; // 鳴らしているはずか（一時停止・曲の終わり・読み込み直しの待ちでは偽）
  online: boolean; // 端末が通信できる状態か（できないあいだは読み込み直さず、つながったときに立て直す）
};

// 読み込み直すまでに待つ時間（ミリ秒）。1 回目は STALL_SEC、そのあとは倍ずつ、MAX_STALL_SEC まで
export function stallWait(tries: number): number {
  return Math.min(STALL_SEC * 2 ** tries, MAX_STALL_SEC) * 1000;
}

// 1 秒ごとの見回り。次の状態と、今読み込み直すかを返す
export function stallStep(state: StallState | null, sample: StallSample): { state: StallState | null; reload: boolean } {
  if (!sample.active) return { state: null, reload: false };
  const fresh = { key: sample.key, time: sample.time, since: sample.now, tries: 0 };
  // 見始め・曲が変わった・再生位置が進んだ：数え直す
  if (!state || state.key !== sample.key || state.time !== sample.time) return { state: fresh, reload: false };
  // 通信できないあいだは数えない（つながったら、改めて待つ）
  if (!sample.online) return { state: { ...state, since: sample.now }, reload: false };
  if (sample.now - state.since < stallWait(state.tries)) return { state, reload: false };
  return { state: { ...state, since: sample.now, tries: state.tries + 1 }, reload: true };
}

// 読み込みに失敗した（通信が切れたなど）ときに、もう一度試すまでの秒数。ここに無い回数目はあきらめて、エラーを出したままにする。
// ファイルが本当に無い場合でも、合わせて 2 分ほどで止める
export const RECOVER_DELAYS_SEC = [2, 5, 10, 20, 30, 60];

export function recoverDelay(tries: number): number | null {
  const sec = RECOVER_DELAYS_SEC[tries];
  return sec === undefined ? null : sec * 1000;
}

// 読み込みに失敗した理由を、サーバーへの問い合わせ（音源の URL に HEAD）の結果から決める。
// 再生器のエラーからは、応答の HTTP の状態が分からない。通信の失敗でも「形式に対応していない」と出る環境があり、
// それだけで決めると、サーバーにつながらないだけなのに「ファイルが移動・削除された」と出てしまう。
//   status：応答の状態（応答が来なければ undefined）／failed：問い合わせ自体が失敗した・時間切れ／online：端末が通信できるか
export type LoadFailure = "missing" | "network" | "unplayable";
export function classifyLoadFailure(probe: { status?: number; failed: boolean }, online: boolean): LoadFailure {
  if (!online || probe.failed || probe.status === undefined) return "network";
  if (probe.status === 404 || probe.status === 410) return "missing"; // サーバーにつながり、曲（ファイル）が無いと答えた
  if (probe.status >= 500 || probe.status === 408 || probe.status === 429) return "network"; // サーバー側の一時的な不調
  return "unplayable"; // つながっていて、ファイルもある：音声として鳴らせない
}
