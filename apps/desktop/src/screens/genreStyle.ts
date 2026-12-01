// ジャンルのタイルの色。ジャンルごとに「色相」（0〜360 の色の向き）だけを決め、明るさと鮮やかさは全ジャンルで同じにする
// （index.css の --genre-* のトークン）。色相だけが違うので、並べても虹のようにうるさくならず、白い文字がどの色でも読める。

// よく知っているジャンルに割り当てる色相。名前は、大文字小文字・記号・空白を除いた形で引く。
// 数の多い JPop・Anime・Soundtrack・Pop・Rock・Electronic・VOCALOID が、並んだときに見分けやすいよう、色相を離してある
const PRESET_HUE: Record<string, number> = {
  jpop: 350,
  anime: 220,
  soundtrack: 255,
  pop: 310,
  pops: 310,
  rock: 30,
  altrock: 45,
  electronic: 290,
  vocaloid: 185,
  game: 150,
  windorchestra: 80,
  hiphop: 60,
  kpop: 335,
  jazz: 70,
  piano: 235,
  dance: 275,
  other: 265,
};

// 名前を引きやすい形にする（全角半角・大文字小文字・記号・空白の違いを無くす）
function normalize(genre: string): string {
  return genre.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

// 名前から数を作る（同じ名前なら、いつも同じ数）
function hashOf(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// ジャンルの色相（0〜359）。決めてあるジャンルはその色、知らないジャンルは名前から自動で決める。
// ジャンルが無い（空）ときは null（色を付けず、無彩色のタイルにする）
export function genreHue(genre: string): number | null {
  const key = normalize(genre);
  if (key === "") return null;
  return PRESET_HUE[key] ?? hashOf(key) % 360;
}
