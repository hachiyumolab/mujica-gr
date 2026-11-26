// ライブラリ画面で使う曲の形と、API 応答からの変換。
// 曲の情報は Mujica API（タグから読んだもの）をそのまま使い、ファイル名からは推測しない。
import type { ApiTrack } from "../qiDrive/client";

// 画面で使う1曲分の情報。durationSec は秒。missing は Qi Drive 上のファイルが見つからない（参照切れ）。
// 年・曲番号・ディスク番号・追加日などは、サーバーの曲にだけある（端末の曲とデモの一部では null や空文字）。
export type Track = {
  id: string;
  title: string;
  artist: string;
  albumArtist: string; // アルバムアーティスト（無ければアーティスト）
  album: string;
  genre: string;
  durationSec: number;
  missing: boolean;
  hasCover: boolean;
  sourcePath: string; // Qi Drive 上の場所（保存ルートからの相対パス）
  format: string; // 音声の形式（Flac・Mp3 など。分からなければ空文字）
  year: number | null; // 年（タグに無ければ null）
  trackNo: number | null; // 曲番号（アルバムの中の何曲目か）
  discNo: number | null; // ディスク番号（何枚目か）
  addedAt: string; // ライブラリに追加した日時（サーバーの形式のまま。分からなければ空文字）
  bitrateKbps: number | null; // ビットレート（kbps）
  sampleRateHz: number | null; // サンプリング周波数（Hz）
  fileSize: number | null; // ファイルの大きさ（バイト）
};

// タグがない項目の表示。ファイル名で代用しない。
export const UNSET = {
  title: "（タイトル未設定）",
  artist: "（不明）",
  album: "（不明）",
};

// 正の整数だけを使い、それ以外（null・0・負・小数でない値）は null にする
function positiveOrNull(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.round(value) : null;
}

// Mujica API の曲を画面の形に変える。タグがない項目は表示用の文言にする。
export function toTrack(raw: ApiTrack): Track {
  return {
    id: raw.id,
    title: raw.title?.trim() || UNSET.title,
    artist: raw.artist?.trim() || UNSET.artist,
    albumArtist: raw.album_artist?.trim() || raw.artist?.trim() || UNSET.artist,
    album: raw.album?.trim() || UNSET.album,
    genre: raw.genre?.trim() ?? "",
    durationSec: Math.max(0, Math.round(raw.duration_ms / 1000)),
    missing: raw.source_missing === true,
    hasCover: raw.has_cover === true,
    sourcePath: raw.source_path,
    format: raw.format?.trim() ?? "",
    year: positiveOrNull(raw.year),
    trackNo: positiveOrNull(raw.track_number),
    discNo: positiveOrNull(raw.disc_number),
    addedAt: raw.added_at?.trim() ?? "",
    bitrateKbps: positiveOrNull(raw.bitrate_kbps),
    sampleRateHz: positiveOrNull(raw.sample_rate_hz),
    fileSize: typeof raw.file_size === "number" && raw.file_size >= 0 ? raw.file_size : null,
  };
}

// 曲が入るアルバムの見分け（アルバムアーティスト＋アルバム名。Apple Music と同じ考え方）
export function albumKeyOfTrack(track: Pick<Track, "albumArtist" | "album">): string {
  return `${track.albumArtist}\u0000${track.album}`;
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
  if (trimmed.length === 0) return "名前を入力してください";
  if ([...trimmed].length > 200) return "名前は 200 文字以内にしてください";
  return null;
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
export function playlistTracks(all: Track[], trackIds: string[]): Track[] {
  const byId = new Map(all.map((t) => [t.id, t] as const));
  return trackIds.flatMap((id) => {
    const track = byId.get(id);
    return track ? [track] : [];
  });
}

// アルバムのジャケットの URL（Mujica API が保存したジャケットを返す）。ジャケットが無い曲では使わない。
export function coverUrl(baseUrl: string, id: string): string {
  const base = baseUrl.trim().replace(/\/+$/, "");
  return `${base}/api/v1/library/tracks/${encodeURIComponent(id)}/cover`;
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
  year: number | null; // 曲の年のうち一番新しいもの（どの曲にも無ければ null）
  addedAt: string; // 曲の追加日時のうち一番新しいもの（どの曲にも無ければ空文字）
  durationSec: number; // 曲の長さの合計（秒）
};

// 曲をアルバム（アーティストとアルバム名の組）ごとにまとめる。並びは曲の並びの順（初めて出た順）。
export function groupAlbums(tracks: Track[]): Album[] {
  const byKey = new Map<string, Album>();
  for (const t of tracks) {
    const key = albumKeyOfTrack(t);
    let album = byKey.get(key);
    if (!album) {
      album = { key, title: t.album, artist: t.albumArtist, trackIds: [], coverTrackId: null, year: null, addedAt: "", durationSec: 0 };
      byKey.set(key, album);
    }
    album.trackIds.push(t.id);
    album.durationSec += t.durationSec;
    if (album.coverTrackId === null && t.hasCover) album.coverTrackId = t.id;
    if (t.year !== null && (album.year === null || t.year > album.year)) album.year = t.year;
    // 追加日時は同じ形式どうしなので、文字のまま比べれば新しいほうが分かる
    if (t.addedAt && t.addedAt > album.addedAt) album.addedAt = t.addedAt;
  }
  return [...byKey.values()];
}

// 曲の音声を再生する URL（Mujica API が Qi Drive から中継する）。
// 末尾の `/` は取り除き、曲 ID は URL に入る形にエスケープする。
export function audioUrl(baseUrl: string, id: string): string {
  const base = baseUrl.trim().replace(/\/+$/, "");
  return `${base}/api/v1/library/tracks/${encodeURIComponent(id)}/audio`;
}

// 曲の表の並べ替えに使える列。
export type SortKey = "title" | "artist" | "album" | "genre" | "time";
export type Sort = { key: SortKey; dir: "asc" | "desc" } | null;

// 文字の比べ方（日本語の読み順に近い並び。数字は数として比べる：「曲2」は「曲10」より前）
const collator = new Intl.Collator("ja", { numeric: true, sensitivity: "base" });

// 曲を並べ替えた新しい配列を返す（元の配列は変えない）。sort が null なら元の並びのまま。
// 同じ値どうしは、アーティスト → アルバム → 元の並び の順で決める（毎回同じ結果になるように）。
export function sortTracks(tracks: Track[], sort: Sort): Track[] {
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
