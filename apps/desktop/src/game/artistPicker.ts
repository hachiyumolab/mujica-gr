// アーティスト検定で選ぶアーティストの一覧を作る（画面から切り離した計算だけ。テストしやすくするため）

/** 一覧の計算に要る、曲の情報 */
export type ArtistSourceTrack = {
  artists: string[]; // 名義ごとに分けたアーティスト名
  album: string;
  art: string | null; // ジャケットの URL（無ければ null）
  heardAt?: number; // この曲を最後にちゃんと聴いた時刻（ミリ秒。聴いていなければ無し）
};

/** 一覧の 1 行 */
export type ArtistEntry = {
  name: string;
  count: number; // 出題できる曲の数
  art: string | null; // 代表のジャケット（いちばん曲の多いアルバムのもの）
  arts: string[]; // 重ねて見せるジャケット（違うアルバムのもの。曲が多い順に最大 3 枚。先頭が代表）
  heardAt: number | null; // そのアーティストの曲を最後に聴いた時刻
};

export type ArtistSort = "count" | "name" | "recent";
export const ARTIST_SORTS: ArtistSort[] = ["count", "name", "recent"];

/**
 * アーティストごとにまとめて、並べ替え、検索で絞る。
 * - count：曲数が多い順（同じなら名前順）
 * - name：名前順
 * - recent：最近聴いた順。聴いたことのないアーティストは、そのあとに曲数順で並べる
 */
export function artistEntries(
  tracks: ArtistSourceTrack[],
  sort: ArtistSort,
  query: string,
  compareName: (a: string, b: string) => number,
): ArtistEntry[] {
  type Group = { count: number; heardAt: number | null; albums: Map<string, { count: number; art: string | null }> };
  const groups = new Map<string, Group>();
  for (const track of tracks) {
    for (const name of track.artists) {
      let group = groups.get(name);
      if (!group) {
        group = { count: 0, heardAt: null, albums: new Map() };
        groups.set(name, group);
      }
      group.count += 1;
      if (track.heardAt !== undefined && (group.heardAt === null || track.heardAt > group.heardAt)) group.heardAt = track.heardAt;
      const album = group.albums.get(track.album) ?? { count: 0, art: null };
      album.count += 1;
      if (album.art === null && track.art) album.art = track.art;
      group.albums.set(track.album, album);
    }
  }
  const needle = query.trim().normalize("NFKC").toLocaleLowerCase();
  const entries: ArtistEntry[] = [];
  for (const [name, group] of groups) {
    if (needle && !name.normalize("NFKC").toLocaleLowerCase().includes(needle)) continue;
    // ジャケット：ジャケットのあるアルバムのうち、このアーティストの曲が多い順に最大 3 枚（同じ数なら、先に出てきた順）
    const arts = [...group.albums.values()]
      .filter((album) => album.art)
      .sort((a, b) => b.count - a.count)
      .slice(0, 3)
      .map((album) => album.art as string);
    entries.push({ name, count: group.count, art: arts[0] ?? null, arts, heardAt: group.heardAt });
  }
  const byCount = (a: ArtistEntry, b: ArtistEntry) => b.count - a.count || compareName(a.name, b.name);
  if (sort === "name") return entries.sort((a, b) => compareName(a.name, b.name));
  if (sort === "recent") {
    return entries.sort((a, b) => {
      if (a.heardAt !== null && b.heardAt !== null) return b.heardAt - a.heardAt || byCount(a, b);
      if (a.heardAt !== null) return -1;
      if (b.heardAt !== null) return 1;
      return byCount(a, b);
    });
  }
  return entries.sort(byCount);
}
