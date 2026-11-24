// ライブラリ画面の架空データ（Qi Drive / Mujica API にはまだ繋がない）。
// 実データに替えるときは、この2つの配列を API 応答の形に合わせて差し替える。

// 1曲分の情報。durationSec は秒。
export type Track = {
  id: number;
  title: string;
  artist: string;
  album: string;
  genre: string;
  durationSec: number;
};

// プレイリスト。trackIds は曲 id の並び順。
export type Playlist = {
  id: string;
  name: string;
  trackIds: number[];
};

export const MOCK_TRACKS: Track[] = [
  { id: 1, title: "夕暮れの駅", artist: "青い波", album: "ふたりの季節", genre: "ポップス", durationSec: 214 },
  { id: 2, title: "午後の散歩", artist: "青い波", album: "ふたりの季節", genre: "ポップス", durationSec: 187 },
  { id: 3, title: "雨の窓辺", artist: "灰色の猫", album: "静かな部屋", genre: "ジャズ", durationSec: 302 },
  { id: 4, title: "ひだまり", artist: "灰色の猫", album: "静かな部屋", genre: "ジャズ", durationSec: 258 },
  { id: 5, title: "星の数え方", artist: "夜の図書館", album: "深夜の本棚", genre: "アンビエント", durationSec: 365 },
  { id: 6, title: "帰り道", artist: "夜の図書館", album: "深夜の本棚", genre: "アンビエント", durationSec: 241 },
  { id: 7, title: "屋上の風", artist: "透明な船", album: "航路", genre: "ロック", durationSec: 199 },
  { id: 8, title: "潮の匂い", artist: "透明な船", album: "航路", genre: "ロック", durationSec: 276 },
  { id: 9, title: "秒針", artist: "時計台", album: "ゆっくりの日々", genre: "クラシック", durationSec: 322 },
  { id: 10, title: "朝の珈琲", artist: "時計台", album: "ゆっくりの日々", genre: "クラシック", durationSec: 194 },
];

export const PLAYLISTS: Playlist[] = [
  { id: "morning", name: "朝のリスト", trackIds: [10, 2, 4, 9] },
  { id: "night", name: "夜更かし", trackIds: [5, 6, 3, 8] },
];
