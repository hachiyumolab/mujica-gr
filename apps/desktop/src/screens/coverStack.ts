// ジャケットが何種類もあるアルバムのタイルで、重ねた絵の置き方を決める。
// ふだん：表の 1 枚を左下に置き、後ろの絵を右上へ少しずつずらして、交互に少し傾けて重ねる。
// マウスを乗せたとき：カードゲームのデッキのパッケージのように、表の 1 枚を真ん中あたりの手前に置き、
//   ほかの絵をそのまわり（上と左右）に散らして並べる。位置・角度・大きさは、わざと不規則にする（整いすぎると、つまらない）。
//   ばらつき方は種（seed）とアルバム（salt）で決まり、ページを開いている間は同じ、開き直すと変わる。
// 長さはすべて、タイルの一辺を 1 とした割合。

export type StackCard = {
  left: number; // ふだんの位置（タイルの左から）
  bottom: number; // ふだんの位置（タイルの下から）
  size: number; // カードの一辺
  tilt: number; // ふだんの傾き（度）
  // マウスを乗せたときの動き（カード自身の大きさに対する割合と、度と、倍率）。CSS の translate・rotate・scale にそのまま渡す
  spreadX: number;
  spreadY: number;
  spreadTilt: number;
  spreadScale: number;
};

// 並べたときに、カードがタイルの中心から離れてよい範囲（となりのタイルを大きく隠さない）
export const SPREAD_REACH = 0.56;

// 決まった種の乱数（mulberry32）。salt を混ぜて、アルバムごとに違う並びにする
function seeded(seed: number, salt: string) {
  let state = seed >>> 0;
  for (const char of salt) state = Math.imul(state ^ char.charCodeAt(0), 16777619) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** count 枚（2〜5）の置き方。先頭が表の 1 枚 */
export function stackLayout(count: number, seed: number, salt: string): StackCard[] {
  const random = seeded(seed, salt);
  const between = (from: number, to: number) => from + (to - from) * random();
  const backs = Math.max(1, count - 1);
  const spread = 0.04 + 0.03 * backs; // ふだんのずらし：後ろ 1 枚で 7%、4 枚で 16%
  const step = spread / backs;
  const size = 1 - spread;

  // 並べたときの置き場所（タイルの中心から。右と下が正）
  const places: { x: number; y: number; tilt: number; size: number }[] = [];
  // 表：真ん中あたりの、少し下。わずかにずらして傾ける
  places.push({ x: between(-0.05, 0.05), y: between(0.04, 0.09), tilt: between(-5, 5), size: between(0.62, 0.68) });
  // 後ろ：上と左右に散らす。向きは均等な割り振りから大きくずらし、距離・傾き・大きさもばらつかせる
  const slots = Array.from({ length: backs }, (_, i) => -170 + (160 * (i + 0.5)) / backs);
  for (let i = slots.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [slots[i], slots[j]] = [slots[j], slots[i]]; // どの絵がどこへ行くかも混ぜる
  }
  for (const slot of slots) {
    const angle = ((slot + between(-22, 22)) * Math.PI) / 180;
    const cardSize = between(0.48, 0.58);
    const limit = SPREAD_REACH - cardSize / 2; // 中心がここより外へ出ると、はみ出しすぎる
    let x = Math.cos(angle) * between(0.13, 0.24);
    let y = Math.sin(angle) * between(0.13, 0.24) + 0.02;
    x = Math.max(-limit, Math.min(limit, x));
    y = Math.max(-limit, Math.min(limit, y));
    // 外向きに傾けることが多いが、ときどき逆に傾ける（不規則さ）
    const outward = Math.sign(x) || 1;
    const tilt = (random() < 0.75 ? outward : -outward) * between(3, 15);
    places.push({ x, y, tilt, size: cardSize });
  }

  return places.slice(0, Math.max(2, count)).map((place, depth) => {
    const left = step * depth;
    const bottom = step * depth;
    const tilt = depth === 0 ? 0 : (depth % 2 ? 1 : -1) * (0.8 + depth * 0.7);
    // ふだんのカードの中心（タイルの左上から）と、並べたときの中心の差を、カード自身の大きさに対する割合にする
    const fromX = left + size / 2;
    const fromY = 1 - bottom - size / 2;
    return {
      left, bottom, size, tilt,
      spreadX: (0.5 + place.x - fromX) / size,
      spreadY: (0.5 + place.y - fromY) / size,
      spreadTilt: place.tilt,
      spreadScale: place.size / size,
    };
  });
}
