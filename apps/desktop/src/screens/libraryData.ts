// ライブラリ画面で使う曲の形と、API 応答からの変換。
// 曲の情報は Mujica API（タグから読んだもの）をそのまま使い、ファイル名からは推測しない。
import type { ApiTrack } from "../qiDrive/client";
import { compareText, inEveryLanguage, t } from "../i18n";

// 画面で使う1曲分の情報。durationSec は秒。missing は音楽フォルダのファイルが見つからない（参照切れ）。
export type Track = {
  id: string;
  contentHash?: string;
  title: string;
  artist: string;
  albumArtist: string; // アルバムアーティスト（無ければアーティスト）
  taggedAlbumArtist?: string; // タグに書かれたアルバムアーティスト
  composer?: string; // タグに書かれた作曲者（アーティストと同じく「; 」区切り）
  album: string;
  genre: string;
  durationSec: number;
  missing: boolean;
  hasCover: boolean;
  coverHash?: string; // ジャケット画像の指紋（同じ絵なら同じ値。古いサーバーや端末の曲には無い）
  sourcePath: string; // 音楽フォルダ内の場所（音楽フォルダからの相対パス）
  format: string; // 音声の形式（Flac・Mp3 など。分からなければ空文字）
  addedAt: string; // ライブラリに登録された日時（「最近追加」の並びに使う。分からなければ空文字）
};

// タグがない項目の表示。ファイル名で代用しない。
// 読むたびに、今の言語の文にする
const UNSET = {
  get title() { return t("unset.title"); },
  get artist() { return t("unset.artist"); },
  get album() { return t("unset.album"); },
};

/** タグが無いときの目印（「不明」など）か。言語を変える前に作った値でも見分ける */
export function isUnsetLabel(value: string): boolean {
  return inEveryLanguage("unset.artist").includes(value) || inEveryLanguage("unset.album").includes(value);
}

// Mujica API の曲を画面の形に変える。タグがない項目は表示用の文言にする。
export function toTrack(raw: ApiTrack): Track {
  const taggedAlbumArtist = raw.album_artist?.trim();
  return {
    id: raw.id,
    ...(raw.content_hash ? { contentHash: raw.content_hash } : {}),
    title: raw.title?.trim() || UNSET.title,
    artist: raw.artist?.trim() || UNSET.artist,
    albumArtist: taggedAlbumArtist || raw.artist?.trim() || UNSET.artist,
    ...(taggedAlbumArtist ? { taggedAlbumArtist } : {}),
    ...(raw.composer?.trim() ? { composer: raw.composer.trim() } : {}),
    album: raw.album?.trim() || UNSET.album,
    genre: raw.genre?.trim() ?? "",
    durationSec: Math.max(0, Math.round(raw.duration_ms / 1000)),
    missing: raw.source_missing === true,
    hasCover: raw.has_cover === true,
    ...(raw.has_cover === true && raw.cover_hash ? { coverHash: raw.cover_hash } : {}),
    sourcePath: raw.source_path,
    format: raw.format?.trim() ?? "",
    addedAt: raw.added_at?.trim() ?? "",
  };
}

// 1 ページの応答（曲と総数）。
export type TrackPage = { items: ApiTrack[]; total: number };

// 曲を最後まで読む。総数に達するか、空のページが来たら止まる（総数が増え続けても無限に読まない）。
// ページを 1 つ読むたびに onProgress へ、そこまでの曲を渡す（読みながら表示するため）。
// isCancelled が真になったら途中で止め、null を返す（接続先や検索語が変わった古い読み込み）。
export async function fetchAllTracks(
  fetchPage: (offset: number, limit: number) => Promise<TrackPage>,
  pageSize: number,
  isCancelled: () => boolean = () => false,
  onProgress: (loaded: TrackPage) => void = () => {},
): Promise<TrackPage | null> {
  const items: ApiTrack[] = [];
  let offset = 0;
  let total = 0;
  for (;;) {
    const page = await fetchPage(offset, pageSize);
    if (isCancelled()) return null;
    total = page.total;
    if (page.items.length === 0) break;
    items.push(...page.items);
    offset += page.items.length;
    onProgress({ items: [...items], total });
    if (offset >= total) break;
  }
  return { items, total };
}

// プレイリスト名の検査。前後の空白を除いて 1〜200 文字。問題があれば理由を返す（無ければ null）。
export function playlistNameError(name: string): string | null {
  const trimmed = name.trim();
  if (trimmed.length === 0) return t("validate.nameEmpty");
  if ([...trimmed].length > 200) return t("validate.nameLong");
  return null;
}

// 新しいプレイリストの名前を決める。base が空なら「新しいプレイリスト」。同じ名前がすでにあれば「 2」「 3」…を付けて、重ならないようにする
export const defaultPlaylistName = () => t("playlist.default");
export function uniquePlaylistName(base: string, existing: string[]): string {
  const name = [...(base.trim() || defaultPlaylistName())].slice(0, 190).join(""); // 末尾の番号のぶん、200 文字より短く切る
  const taken = new Set(existing.map((n) => n.trim()));
  if (!taken.has(name)) return name;
  for (let n = 2; ; n++) {
    if (!taken.has(`${name} ${n}`)) return `${name} ${n}`;
  }
}

// 並びの中の 1 つを、別の項目の前（after が偽）か後ろ（真）へ動かした新しい並びを返す。
// 動かす項目か目印が並びに無いとき、動かしても並びが変わらないときは null
export function moveBefore(ids: string[], id: string, targetId: string, after: boolean): string[] | null {
  if (id === targetId || !ids.includes(id) || !ids.includes(targetId)) return null;
  const rest = ids.filter((x) => x !== id);
  const at = rest.indexOf(targetId) + (after ? 1 : 0);
  const next = [...rest.slice(0, at), id, ...rest.slice(at)];
  return next.every((x, i) => x === ids[i]) ? null : next;
}

// 覚えておいた並び順（ids）を、一覧に当てる。ids にあるものを、その順で先頭に並べる。
// ids に無いもの（あとから作ったものなど）は、元の並びのまま最後に付く。一覧に無い ID は無視する
export function sortByOrder<T extends { id: string }>(items: T[], ids: string[]): T[] {
  if (ids.length === 0) return items;
  const byId = new Map(items.map((item) => [item.id, item]));
  const first = ids.flatMap((id) => {
    const item = byId.get(id);
    byId.delete(id); // 同じ ID が重なっていても、1 回だけ使う
    return item ? [item] : [];
  });
  const listed = new Set(first.map((item) => item.id));
  return [...first, ...items.filter((item) => !listed.has(item.id))];
}

// 複数の曲 ID を、並べた順に末尾へ足した並びを返す。すでに入っている曲は飛ばす（重複させない）。
// 1 曲も増えないときは null。
export function appendTrackIds(trackIds: string[], ids: string[]): string[] | null {
  const have = new Set(trackIds);
  const added: string[] = [];
  for (const id of ids) {
    if (have.has(id)) continue;
    have.add(id);
    added.push(id);
  }
  return added.length === 0 ? null : [...trackIds, ...added];
}

// 複数の曲 ID を外した並びを返す。1 曲も外れないときは null。
export function withoutTrackIds(trackIds: string[], ids: string[]): string[] | null {
  const drop = new Set(ids);
  const next = trackIds.filter((t) => !drop.has(t));
  return next.length === trackIds.length ? null : next;
}

// 一覧の並び（order）の中で、from から to までの曲 ID を並びの順で返す（Shift を押したままのクリックでの範囲選択）。
// どちらかが一覧に無ければ、to だけを返す。
export function rangeIds(order: string[], from: string, to: string): string[] {
  const a = order.indexOf(from);
  const b = order.indexOf(to);
  if (a < 0 || b < 0) return order.includes(to) ? [to] : [];
  return order.slice(Math.min(a, b), Math.max(a, b) + 1);
}

// 曲 ID を末尾に足した並びを返す。すでに入っていれば null（重複させない）。
export function appendTrackId(trackIds: string[], id: string): string[] | null {
  return trackIds.includes(id) ? null : [...trackIds, id];
}

// 曲 ID を外した並びを返す。入っていなければ null。
export function withoutTrackId(trackIds: string[], id: string): string[] | null {
  return trackIds.includes(id) ? trackIds.filter((t) => t !== id) : null;
}

// 曲を 1 つ上（-1）か下（+1）に動かした並びを返す。端で動かせない・曲が無いときは null。
export function moveTrackId(trackIds: string[], id: string, dir: -1 | 1): string[] | null {
  const from = trackIds.indexOf(id);
  const to = from + dir;
  if (from < 0 || to < 0 || to >= trackIds.length) return null;
  const next = [...trackIds];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

// 曲 id を、別の曲 targetId の前（after が偽）か後ろ（after が真）へ動かした並びを返す（ドラッグでの並べ替え）。
// 位置は「何番目か」ではなく「どの曲の前後か」で決める（表示中の一覧には、読み込めていない曲が抜けていることがあるため）。
// 動かせない（どちらかが無い・自分自身）か、並びが変わらないときは null。
export function moveTrackIdTo(trackIds: string[], id: string, targetId: string, after: boolean): string[] | null {
  if (id === targetId || !trackIds.includes(id) || !trackIds.includes(targetId)) return null;
  const rest = trackIds.filter((t) => t !== id);
  const at = rest.indexOf(targetId) + (after ? 1 : 0);
  const next = [...rest.slice(0, at), id, ...rest.slice(at)];
  return next.every((t, i) => t === trackIds[i]) ? null : next;
}

// プレイリストの曲を、プレイリストの並び順で取り出す。
// 読み込んだ曲の中に無い id（一覧の上限や検索で外れたもの）は飛ばす。
// 検索語を含む曲（曲名・アーティスト・アルバム・ジャンル。全角半角・大文字小文字は区別しない）
export function matchTracks(tracks: Track[], query: string): Track[] {
  const needle = query.trim().normalize("NFKC").toLocaleLowerCase();
  if (!needle) return tracks;
  return tracks.filter((track) => [track.title, track.artist, track.albumArtist, track.album, track.genre, track.composer ?? ""]
    .some((text) => text.normalize("NFKC").toLocaleLowerCase().includes(needle)));
}

// 編集の窓で作った並びに、窓を開いているあいだにほかの所（ほかの端末・同期）で足された曲を、末尾に残す。
// 窓は開いた時点の中身で作るので、そのまま保存すると、あとから足された曲が消えてしまう。
// 開いた時点にあった曲を窓で外したときは、外したままにする。
export function keepAddedElsewhere(opened: string[], latest: string[], edited: string[]): string[] {
  const known = new Set([...opened, ...edited]);
  const added = latest.filter((id) => !known.has(id));
  return added.length === 0 ? edited : [...edited, ...added];
}

export function playlistTracks(all: Track[], trackIds: string[]): Track[] {
  const byId = new Map(all.map((t) => [t.id, t] as const));
  return trackIds.flatMap((id) => {
    const track = byId.get(id);
    return track ? [track] : [];
  });
}

// サーバーが作るジャケットの大きさ（一覧の行・カードや下の帯・大きな再生画面）
export type CoverSize = 160 | 480 | 960;

// 同じジャケットの別の大きさの URL にする（サーバーのジャケットでない URL はそのまま）
export function coverAt(url: string, size: CoverSize): string {
  return url.replace(/(\/api\/v1\/library\/tracks\/[^/?#]+\/cover\?size=)\d+/, `$1${size}`);
}

// アルバムのジャケットの URL（Mujica API が保存したジャケットを返す）。ジャケットが無い曲では使わない。
export function coverUrl(baseUrl: string, id: string, version?: string, size: CoverSize = 480): string {
  const base = baseUrl.trim().replace(/\/+$/, "");
  const url = `${base}/api/v1/library/tracks/${encodeURIComponent(id)}/cover?size=${size}`;
  return version ? `${url}&v=${encodeURIComponent(version)}` : url;
}

// アルバムの曲が置かれているフォルダのうち、一番多いものを送り先にする。
// 同数のときは先に出てきたほう。どれも無い（ルートだけ、または空）ときは保存ルート（空文字）。
export function suggestFolder(sourcePaths: string[]): string {
  const counts = new Map<string, number>();
  for (const path of sourcePaths) {
    const i = path.lastIndexOf("/");
    const folder = i < 0 ? "" : path.slice(0, i);
    counts.set(folder, (counts.get(folder) ?? 0) + 1);
  }
  let best = "";
  let bestCount = 0;
  for (const [folder, count] of counts) {
    if (count > bestCount) {
      best = folder;
      bestCount = count;
    }
  }
  return best;
}

// アルバムの一覧の 1 項目（アルバムアーティスト＋アルバム名で同じアルバムと判定する）。曲はアーティストとアルバムの組で束ねる。
export type Album = {
  key: string;
  title: string;
  artist: string;
  trackIds: string[];
  coverTrackId: string | null; // ジャケットを持つ曲のうち先頭の曲（無ければ null）
  // ジャケットの種類ごとに 1 曲ずつ（出てきた順）。1 種類なら [coverTrackId]、ジャケットが無ければ空。
  // 指紋の無い曲（古いサーバー）は、見分けられないので、まとめて 1 種類に数える
  coverTrackIds: string[];
};

// 曲をアルバム（アーティストとアルバム名の組）ごとにまとめる。並びは曲の並びの順（初めて出た順）。
export function groupAlbums(tracks: Track[]): Album[] {
  const byKey = new Map<string, Album>();
  const seen = new Map<string, Set<string>>(); // アルバムごとに、見たジャケットの指紋
  for (const t of tracks) {
    const key = `${t.albumArtist}\u0000${t.album}`;
    let album = byKey.get(key);
    if (!album) {
      album = { key, title: t.album, artist: t.albumArtist, trackIds: [], coverTrackId: null, coverTrackIds: [] };
      byKey.set(key, album);
      seen.set(key, new Set());
    }
    album.trackIds.push(t.id);
    if (!t.hasCover) continue;
    if (album.coverTrackId === null) album.coverTrackId = t.id;
    const kinds = seen.get(key)!;
    const kind = t.coverHash ?? "";
    if (!kinds.has(kind)) {
      kinds.add(kind);
      album.coverTrackIds.push(t.id);
    }
  }
  return [...byKey.values()];
}

// 重ねて見せるジャケットの、いちばん多い枚数（表の 1 枚＋後ろ 4 枚）。小さいタイルでこれより重ねると、縁が細い線の束になって読めない
export const MAX_STACKED_COVERS = 5;

// ジャケットが何種類もあるアルバムで、重ねて見せる曲を選ぶ（先頭が表の 1 枚）。
// seed が同じなら同じ選び方（ページを開いている間は変えない）、seed を変えると選び直す。salt（アルバムのキー）で、アルバムごとに違う選び方にする
export function pickCovers(ids: readonly string[], seed: number, salt: string, max = MAX_STACKED_COVERS): string[] {
  if (ids.length <= 1) return [...ids];
  let state = seed >>> 0;
  for (const char of salt) state = Math.imul(state ^ char.charCodeAt(0), 16777619) >>> 0; // FNV の混ぜ方
  const random = () => {
    // mulberry32：小さくて速い、決まった種の乱数
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const shuffled = [...ids];
  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled.slice(0, max);
}

// 曲の音声を再生する URL（Mujica API が音楽フォルダのファイルを返す）。
// 末尾の `/` は取り除き、曲 ID は URL に入る形にエスケープする。
export function audioUrl(baseUrl: string, id: string, quality: "original" | "standard" | "saver" = "original"): string {
  const base = baseUrl.trim().replace(/\/+$/, "");
  const url = `${base}/api/v1/library/tracks/${encodeURIComponent(id)}/audio`;
  return quality === "original" ? url : `${url}?quality=${quality}`;
}

// 曲の表の並べ替えに使える列。
// added は「追加日」（「曲」のページの並び順の選択肢から使う。表の見出しには無い）
export type SortKey = "title" | "artist" | "album" | "genre" | "time" | "added" | "plays";
export type Sort = { key: SortKey; dir: "asc" | "desc" } | null;

// 文字の比べ方（今の言語の読み順。数字は数として比べる：「曲2」は「曲10」より前）
const collator = { compare: compareText };

// 曲を並べ替えた新しい配列を返す（元の配列は変えない）。sort が null なら元の並びのまま。
// 同じ値どうしは、アーティスト → アルバム → 元の並び の順で決める（毎回同じ結果になるように）。
// plays は曲の再生回数（「再生回数」で並べるときに使う。渡さなければ 0 回とみなす）
export function sortTracks(tracks: Track[], sort: Sort, plays?: (t: Track) => number): Track[] {
  if (sort === null) return tracks;
  const sign = sort.dir === "asc" ? 1 : -1;
  const primary = (a: Track, b: Track): number => {
    switch (sort.key) {
      case "title":
        return collator.compare(a.title, b.title);
      case "artist":
        return collator.compare(a.artist, b.artist);
      case "album":
        return collator.compare(a.album, b.album);
      case "genre":
        return collator.compare(a.genre, b.genre);
      case "time":
        return a.durationSec - b.durationSec;
      case "added":
        // 日時は「2026-11-26 15:52:13」の形なので、文字のまま比べられる
        return a.addedAt.localeCompare(b.addedAt);
      case "plays":
        return (plays?.(a) ?? 0) - (plays?.(b) ?? 0);
    }
  };
  return tracks
    .map((t, i) => ({ t, i }))
    .sort(
      (x, y) =>
        sign * primary(x.t, y.t) ||
        collator.compare(x.t.artist, y.t.artist) ||
        collator.compare(x.t.album, y.t.album) ||
        x.i - y.i,
    )
    .map((x) => x.t);
}

// 見出しを押したときの次の並び：昇順 → 降順 → 元の並び（別の列なら昇順から）
export function nextSort(current: Sort, key: SortKey): Sort {
  if (current === null || current.key !== key) return { key, dir: "asc" };
  if (current.dir === "asc") return { key, dir: "desc" };
  return null;
}

// アーティストの一覧の 1 項目。
export type ArtistGroup = {
  name: string;
  trackIds: string[];
  albumCount: number; // アルバムの数
  coverTrackId: string | null; // ジャケットを持つ曲のうち先頭の曲（無ければ null）
};

// アーティストのタグの 1 人分。キャラソンの「キャラ（CV: 声優）」は、キャラと声優に分けて持つ
export type ArtistCredit = { name: string; actor?: string };

// ARTIST タグは半角セミコロンと半角スペースの組み合わせで区切る。
export function artistCredits(value: string): ArtistCredit[] {
  const credits: ArtistCredit[] = [];
  for (const entry of value.split("; ")) {
    const name = entry.trim();
    if (!name) continue;
    // タグの末尾では空白が取り除かれるので、CV 表記の直後に残るセミコロンも受け付ける。
    const credit = /^(.+?)\s*（CV:\s*([^（）]+)）\s*;?$/i.exec(name);
    const character = credit?.[1].trim();
    const actor = credit?.[2].trim();
    credits.push(character && actor ? { name: character, actor } : { name });
  }
  return credits;
}

// キャラのアーティストページの名前。声優まで入れて「キャラ（CV: 声優）」にする
export function creditName(credit: ArtistCredit): string {
  return credit.actor ? `${credit.name}（CV: ${credit.actor}）` : credit.name;
}

// 画面に出すアーティスト名。タグの区切り（「; 」）を、読みやすい「、」に変える。
// 検索や「アーティスト」の分け方には、元の文字（artistNames）を使う
export function formatArtists(value: string): string {
  return artistCredits(value).map(creditName).join("、") || value;
}

// アーティストのページに分ける名前。キャラは「キャラ（CV: 声優）」、声優は声優のページにも入れる
export function artistNames(value: string): string[] {
  const names = new Set<string>();
  for (const credit of artistCredits(value)) {
    names.add(creditName(credit));
    if (credit.actor) names.add(credit.actor);
  }
  return names.size ? [...names] : [UNSET.artist];
}

// アルバム名義はタグ全体で扱い、未設定の場合はグループに加えない。
export function artistNamesOf(track: Track, albumOnly: boolean): string[] {
  if (albumOnly) return track.taggedAlbumArtist ? [track.taggedAlbumArtist] : [];
  // ふだんの一覧とページには、アーティストとアルバムアーティストの両方を出す（まとめ用の名前は人ではないので除く）
  const albumNames = track.taggedAlbumArtist
    ? artistNames(track.taggedAlbumArtist).filter((name) => !isCompilationName(name))
    : [];
  const names = artistNames(track.artist).filter((name) => !albumNames.length || name !== UNSET.artist);
  return [...new Set([...names, ...albumNames])];
}

// オムニバス盤のアルバムアーティストに入れる、まとめ用の名前
function isCompilationName(name: string): boolean {
  const key = name.normalize("NFKC").toLowerCase().replace(/[\s.・]/g, "");
  return ["variousartists", "various", "va", "ヴァリアスアーティスト", "ヴァリアスアーティスツ", "オムニバス"].includes(key);
}

// 作曲者の名前（区切りやキャラの扱いはアーティストと同じ）。作曲者の無い曲は空
export function composerNamesOf(track: Track): string[] {
  return track.composer ? artistNames(track.composer) : [];
}

// アーティストのページの曲。歌った曲を先に、作曲しただけの曲をそのあとに並べる。
// composedFrom は「作曲した曲」が始まる位置（無ければ null）
export function artistPageTracks(tracks: Track[], name: string, albumOnly: boolean): { tracks: Track[]; composedFrom: number | null } {
  const sung: Track[] = [];
  const composed: Track[] = [];
  for (const track of tracks) {
    if (artistNamesOf(track, albumOnly).includes(name)) sung.push(track);
    else if (!albumOnly && composerNamesOf(track).includes(name)) composed.push(track);
  }
  return { tracks: [...sung, ...composed], composedFrom: composed.length ? sung.length : null };
}

// アーティストの一覧。一覧には歌った人だけを出す（作曲だけの人が並ぶと、歌手を探しにくい）。
// 検索しているときは、名前が検索に合う作曲者も出す（作曲だけの人のページを開けるように）
export function groupArtists(tracks: Track[], albumOnly = false, query = ""): ArtistGroup[] {
  const needle = albumOnly ? "" : query.trim().normalize("NFKC").toLocaleLowerCase();
  const byName = new Map<string, ArtistGroup & { albums: Set<string> }>();
  const add = (name: string, t: Track) => {
    let group = byName.get(name);
    if (!group) {
      group = { name, trackIds: [], albumCount: 0, coverTrackId: null, albums: new Set() };
      byName.set(name, group);
    }
    if (group.trackIds.includes(t.id)) return;
    group.trackIds.push(t.id);
    group.albums.add(JSON.stringify([t.albumArtist, t.album]));
    if (group.coverTrackId === null && t.hasCover) group.coverTrackId = t.id;
  };
  for (const t of tracks) {
    for (const name of artistNamesOf(t, albumOnly)) add(name, t);
    if (needle) {
      for (const name of composerNamesOf(t)) if (name.normalize("NFKC").toLocaleLowerCase().includes(needle)) add(name, t);
    }
  }
  const order = { compare: compareText };
  return [...byName.values()]
    .map(({ albums, ...g }) => ({ ...g, albumCount: albums.size }))
    .sort((a, b) => order.compare(a.name, b.name));
}

// ジャンルの一覧の 1 項目。genre はタグの値そのまま（ジャンルの無い曲は空文字）。
export type GenreGroup = {
  genre: string;
  trackIds: string[];
  coverTrackIds: string[]; // ジャケットを持つ曲（違うアルバムから最大 4 曲。タイルの絵に使う）
};

// 曲をジャンルごとにまとめる。並びは曲の多い順（同じなら名前順）。ジャンルの無い曲は最後にまとめる。
export function groupGenres(tracks: Track[]): GenreGroup[] {
  const byGenre = new Map<string, GenreGroup & { albums: Set<string> }>();
  for (const t of tracks) {
    let g = byGenre.get(t.genre);
    if (!g) {
      g = { genre: t.genre, trackIds: [], coverTrackIds: [], albums: new Set() };
      byGenre.set(t.genre, g);
    }
    g.trackIds.push(t.id);
    const albumKey = `${t.albumArtist}\u0000${t.album}`;
    if (t.hasCover && g.coverTrackIds.length < 4 && !g.albums.has(albumKey)) {
      g.coverTrackIds.push(t.id);
      g.albums.add(albumKey);
    }
  }
  const order = { compare: compareText };
  return [...byGenre.values()]
    .map(({ albums: _albums, ...g }) => g)
    .sort((a, b) => {
      if ((a.genre === "") !== (b.genre === "")) return a.genre === "" ? 1 : -1;
      return b.trackIds.length - a.trackIds.length || order.compare(a.genre, b.genre);
    });
}
