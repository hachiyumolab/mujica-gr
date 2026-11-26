// ライブラリの曲を「アルバム」「アーティスト」「最近追加」「検索」の形に組み直す小さな関数。
// 画面（React）に触らないので、そのままテストできる（browse.test.ts）。
// 並べ方の根拠は docs/desktop-ux.md の 5 章にまとめている。
import { UNSET, albumKeyOfTrack, type Album, type Track } from "./libraryData";

// 日本語の読みに近い並び（数字は数として比べる：「2」は「10」より前）。曲の表の並べ替えと同じ比べ方
const collator = new Intl.Collator("ja", { numeric: true, sensitivity: "base" });

// 名前を比べる。タグが無い「（不明）」は、いつも最後に回す（先頭に来ると、一覧の入口がふさがるため）
function compareNames(a: string, b: string, unknown: string): number {
  if (a === b) return 0;
  if (a === unknown) return 1;
  if (b === unknown) return -1;
  return collator.compare(a, b);
}

// 数を比べる。null（分からない）はいつも最後
function compareNullableAsc(a: number | null, b: number | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a - b;
}

// 新しい年から並べる。null（年が分からない）はいつも最後
function compareYearDesc(a: number | null, b: number | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return b - a;
}

// アルバムをアーティスト → タイトルの順に比べる（同じ値のときの決まった並び）
function compareArtistTitle(a: Album, b: Album): number {
  return compareNames(a.artist, b.artist, UNSET.artist) || compareNames(a.title, b.title, UNSET.album);
}

// ===== 検索 =====

// 比べやすい形にそろえる：全角と半角（NFKC）、大文字と小文字、カタカナとひらがなの違いをなくす。
// 「ﾋﾀﾞﾏﾘ」「ヒダマリ」「ひだまり」が同じものとして見つかる。
export function foldForSearch(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
}

// 検索語を空白で区切る（全角の空白も、NFKC で半角にそろうので区切りになる）
export function searchTerms(query: string): string[] {
  return foldForSearch(query).split(/\s+/).filter(Boolean);
}

// すべての語を含むか（語の順番は問わない。「波 夏」でも「夏 波」でも同じ結果）
function includesAll(haystack: string, terms: string[]): boolean {
  return terms.every((term) => haystack.includes(term));
}

// 曲を検索する関数を作る。曲の文字は最初に一度だけそろえておく（1 文字打つたびに全曲をそろえ直さない）。
// 並び：曲名にすべての語が入る曲を先に、アーティストやアルバム名で当たった曲を後に（それぞれの中は元の並び）。
export function makeTrackSearch(tracks: Track[]): (query: string) => Track[] {
  const titles = tracks.map((t) => foldForSearch(t.title));
  const others = tracks.map((t) => foldForSearch([t.artist, t.albumArtist, t.album, t.genre].join("\n")));
  return (query) => {
    const terms = searchTerms(query);
    if (terms.length === 0) return [];
    const byTitle: Track[] = [];
    const byOther: Track[] = [];
    tracks.forEach((track, i) => {
      if (includesAll(titles[i], terms)) byTitle.push(track);
      else if (includesAll(`${titles[i]}\n${others[i]}`, terms)) byOther.push(track);
    });
    return [...byTitle, ...byOther];
  };
}

// 名前が語で始まるものを先に（「青」で探したとき「青い波」を「深い青」より先に出す）。それ以外は元の並び
function rankByPrefix<T>(items: T[], nameOf: (item: T) => string, terms: string[]): T[] {
  const first = terms[0];
  const head = items.filter((item) => foldForSearch(nameOf(item)).startsWith(first));
  const rest = items.filter((item) => !foldForSearch(nameOf(item)).startsWith(first));
  return [...head, ...rest];
}

// アルバムを検索する（アルバム名とアルバムアーティストから）
export function searchAlbums(albums: Album[], query: string): Album[] {
  const terms = searchTerms(query);
  if (terms.length === 0) return [];
  const hits = albums.filter((a) => includesAll(foldForSearch(`${a.title}\n${a.artist}`), terms));
  return rankByPrefix(hits, (a) => a.title, terms);
}

// アーティストを検索する（名前から）
export function searchArtists(artists: Artist[], query: string): Artist[] {
  const terms = searchTerms(query);
  if (terms.length === 0) return [];
  const hits = artists.filter((a) => includesAll(foldForSearch(a.name), terms));
  return rankByPrefix(hits, (a) => a.name, terms);
}

// ===== アルバム =====

// アルバムの一覧の並べ方
export type AlbumSort = "artist" | "title" | "recent" | "year";

// 並べ方の選択肢（画面の「並べ替え」に出す順。既定のアーティスト順を先頭に）
export const ALBUM_SORTS: { key: AlbumSort; label: string }[] = [
  { key: "artist", label: "アーティスト" },
  { key: "title", label: "タイトル" },
  { key: "recent", label: "追加した日（新しい順）" },
  { key: "year", label: "年（新しい順）" },
];

// 保存した並べ方を読む。知らない値なら既定（アーティスト順）
export function parseAlbumSort(raw: string | null): AlbumSort {
  return ALBUM_SORTS.some((s) => s.key === raw) ? (raw as AlbumSort) : "artist";
}

// アルバムを並べた新しい配列を返す（元の配列は変えない）。同じ値どうしはアーティスト → タイトルの順
export function sortAlbums(albums: Album[], sort: AlbumSort): Album[] {
  const list = [...albums];
  switch (sort) {
    case "artist":
      return list.sort(compareArtistTitle);
    case "title":
      return list.sort((a, b) => compareNames(a.title, b.title, UNSET.album) || compareNames(a.artist, b.artist, UNSET.artist));
    case "recent":
      // 追加日時は同じ形式どうしなので、文字のまま比べられる。日時が無いものは最後
      return list.sort((a, b) => {
        if (a.addedAt === b.addedAt) return compareArtistTitle(a, b);
        if (!a.addedAt) return 1;
        if (!b.addedAt) return -1;
        return a.addedAt < b.addedAt ? 1 : -1;
      });
    case "year":
      return list.sort((a, b) => compareYearDesc(a.year, b.year) || compareArtistTitle(a, b));
  }
}

// アルバムの曲を収録順にする：ディスク番号 → 曲番号 → 元の並び。
// ディスク番号が無い曲は 1 枚目、曲番号が無い曲は番号のある曲の後ろ（元の並びのまま）に置く。
export function albumTrackOrder(tracks: Track[]): Track[] {
  return tracks
    .map((track, i) => ({ track, i }))
    .sort(
      (x, y) =>
        (x.track.discNo ?? 1) - (y.track.discNo ?? 1) ||
        compareNullableAsc(x.track.trackNo, y.track.trackNo) ||
        x.i - y.i,
    )
    .map((x) => x.track);
}

// ディスクごとのまとまり（「ディスク 1」などの見出しを出すため）
export type DiscSection = { disc: number; tracks: Track[] };

// 収録順に並べた曲を、ディスクごとに分ける。ディスクが 1 枚だけなら見出しは要らないので空を返す
export function discSections(ordered: Track[]): DiscSection[] {
  const sections: DiscSection[] = [];
  for (const track of ordered) {
    const disc = track.discNo ?? 1;
    const last = sections[sections.length - 1];
    if (last && last.disc === disc) last.tracks.push(track);
    else sections.push({ disc, tracks: [track] });
  }
  return sections.length < 2 ? [] : sections;
}

// アルバムの中に、アルバムアーティストと違うアーティストの曲があるか（あれば表にアーティストの列を出す）
export function hasGuestArtists(tracks: Track[]): boolean {
  return tracks.some((t) => t.artist !== t.albumArtist);
}

// ===== アーティスト =====

// アーティスト（アルバムアーティストでまとめる）。
// 曲の数は、アーティストの画面に出す曲（artistTracks）と同じ数え方：アルバムアーティストか、曲のアーティストが同じ曲。
// 一覧のカードと画面で数が違うと、どちらが正しいのか迷うため（P7）
export type Artist = {
  name: string;
  albumKeys: string[]; // 新しい年から
  trackCount: number;
  coverTrackId: string | null; // 一番新しいアルバムのうち、ジャケットのあるもの
};

// アルバムをアルバムアーティストごとにまとめる。並びは名前の順（「（不明）」は最後）。
// tracks を渡すと、ほかのアーティストのアルバムに入っている曲（客演など）も曲の数に入れる
export function groupArtists(albums: Album[], tracks: Track[] = []): Artist[] {
  const byName = new Map<string, Album[]>();
  for (const album of albums) {
    const list = byName.get(album.artist) ?? [];
    list.push(album);
    byName.set(album.artist, list);
  }
  // 曲の数（同じ曲を 1 人のアーティストに二度数えないよう、名前の組にしてから数える）
  const counts = new Map<string, number>();
  for (const t of tracks) {
    for (const name of new Set([t.albumArtist, t.artist])) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const artists: Artist[] = [];
  for (const [name, list] of byName) {
    const ordered = orderArtistAlbums(list);
    artists.push({
      name,
      albumKeys: ordered.map((a) => a.key),
      trackCount: tracks.length > 0 ? (counts.get(name) ?? 0) : ordered.reduce((sum, a) => sum + a.trackIds.length, 0),
      coverTrackId: ordered.find((a) => a.coverTrackId !== null)?.coverTrackId ?? null,
    });
  }
  return artists.sort((a, b) => compareNames(a.name, b.name, UNSET.artist));
}

// アーティストのアルバムの並び：新しい年から（年が無いものは後ろ）、同じ年はタイトルの順
function orderArtistAlbums(albums: Album[]): Album[] {
  return [...albums].sort((a, b) => compareYearDesc(a.year, b.year) || compareNames(a.title, b.title, UNSET.album));
}

// アーティストの画面に出すアルバム（アルバムアーティストが同じもの）
export function artistAlbums(albums: Album[], name: string): Album[] {
  return orderArtistAlbums(albums.filter((a) => a.artist === name));
}

// アーティストの画面に出す曲：アルバムアーティストか、曲のアーティストが同じ曲。
// 並び：アルバム（新しい年から → タイトル）→ ディスク → 曲番号 → 元の並び。
export function artistTracks(tracks: Track[], albums: Album[], name: string): Track[] {
  const albumByKey = new Map(albums.map((a) => [a.key, a] as const));
  const matched = tracks.map((track, i) => ({ track, i })).filter(({ track }) => track.albumArtist === name || track.artist === name);
  return matched
    .sort((x, y) => {
      const ax = albumByKey.get(albumKeyOfTrack(x.track));
      const ay = albumByKey.get(albumKeyOfTrack(y.track));
      return (
        compareYearDesc(ax?.year ?? null, ay?.year ?? null) ||
        compareNames(x.track.album, y.track.album, UNSET.album) ||
        compareNames(x.track.albumArtist, y.track.albumArtist, UNSET.artist) ||
        (x.track.discNo ?? 1) - (y.track.discNo ?? 1) ||
        compareNullableAsc(x.track.trackNo, y.track.trackNo) ||
        x.i - y.i
      );
    })
    .map((x) => x.track);
}

// ===== 最近追加した項目 =====

const DAY_MS = 86_400_000;

// サーバーの日時をミリ秒にする。サーバーは UTC の「YYYY-MM-DD HH:MM:SS」（SQLite の CURRENT_TIMESTAMP）で返す。
// この形は時差の印が無いので、UTC として読む（そのまま読むと、端末の時刻として読まれてずれる）。ISO 形式も読める。
export function parseTimestamp(text: string): number | null {
  const s = text.trim();
  if (!s) return null;
  const sqlite = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(s);
  const ms = Date.parse(sqlite ? `${s.replace(" ", "T")}Z` : s);
  return Number.isNaN(ms) ? null : ms;
}

// 最近追加したアルバムのまとまり（「この 7 日間」など）
export type RecentGroup = { label: string; albums: Album[] };

// アルバムを追加した日の新しい順に並べ、期間ごとに分ける。中身の無い期間は出さない。追加日の分からないアルバムは出さない
export function recentAlbumGroups(albums: Album[], now: number): RecentGroup[] {
  const dated = albums
    .map((album) => ({ album, at: parseTimestamp(album.addedAt) }))
    .filter((x): x is { album: Album; at: number } => x.at !== null)
    .sort((x, y) => y.at - x.at || compareArtistTitle(x.album, y.album));
  const groups: RecentGroup[] = [
    { label: "この 7 日間", albums: [] },
    { label: "この 30 日間", albums: [] },
    { label: "それより前", albums: [] },
  ];
  for (const { album, at } of dated) {
    const age = now - at;
    if (age <= 7 * DAY_MS) groups[0].albums.push(album);
    else if (age <= 30 * DAY_MS) groups[1].albums.push(album);
    else groups[2].albums.push(album);
  }
  return groups.filter((g) => g.albums.length > 0);
}
