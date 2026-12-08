import { compareText, t } from "../i18n";
import { isUnsetLabel } from "../screens/libraryData";
// 画面と保存の双方で使う曲の参照。曲を外した後も、当時の名前を表示できる。
export type TrackMemory = {
  id: string;
  contentHash?: string;
  title: string;
  artist: string;
  album: string;
  albumArtist?: string;
  genre?: string;
};

export type Listen = {
  id: string;
  scope: string;
  track: TrackMemory;
  startedAt: number;
  counted: boolean;
};

// 読むたびに、今の言語の名前にする。
// personal-current は「お気に入り」（ハート）、personal-favorites は「スター付き」（星）。
// 保存の名前（ID）は、前の「マイブーム」「マイベスト」のときのまま使い、入っている曲をそのまま引き継ぐ
export const PERSONAL_LISTS = {
  get "personal-current"() { return t("personal.current"); },
  get "personal-favorites"() { return t("personal.favorites"); },
};
export type PersonalListId = keyof typeof PERSONAL_LISTS;

export function isPersonalList(id: string): id is PersonalListId {
  return id === "personal-current" || id === "personal-favorites";
}

// 曲の印（ハート＝お気に入り、星＝スター付き）と、入れる個人リスト
export type TrackMark = "like" | "star";
export const MARK_LISTS: Record<TrackMark, PersonalListId> = { like: "personal-current", star: "personal-favorites" };

// 個人リストから、1 曲を外す（同じ音源として扱うものは、すべて外す）
export function withoutTrack(tracks: TrackMemory[], memory: TrackMemory, resolve: (track: TrackMemory) => string | undefined): TrackMemory[] {
  const key = trackKey(memory);
  return tracks.filter((track) => trackKey(track) !== key && (resolve(track) ?? track.id) !== memory.id);
}

export type PastList = { id: string; startedAt: number; endedAt: number; tracks: TrackMemory[] };
export type ListeningProfile = {
  revision: number;
  currentSince: number | null;
  lists: Record<PersonalListId, TrackMemory[]>;
  past: PastList[];
};

export function emptyProfile(): ListeningProfile {
  return { revision: 0, currentSince: null, lists: { "personal-current": [], "personal-favorites": [] }, past: [] };
}

export function trackKey(track: TrackMemory): string {
  return track.contentHash ? `hash:${track.contentHash}` : `id:${track.id}`;
}

// 曲ごとの再生回数（曲のキー → 回数）。数えるのは、ちゃんと聴いた回（counted）だけ。並べ替えの「再生回数」に使う
export function playCounts(listens: Listen[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const event of listens) {
    if (!event.counted) continue;
    const key = trackKey(event.track);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

export function listenThreshold(duration: number): number {
  return Number.isFinite(duration) && duration > 0 ? Math.min(30, duration / 2) : 30;
}

// 経過した時計時間で上限をかけ、シークで移動した分は聴取時間に含めない。
export function heardDelta(previous: number, position: number, elapsed: number, rate: number): number {
  const delta = position - previous;
  return delta > 0 && elapsed >= 0 && delta <= elapsed * rate + 0.25 ? Math.min(delta, elapsed * rate) : 0;
}

export type Period = "month" | "year" | "all";
export type RankingKind = "track" | "artist" | "album";

export function rankedListens(listens: Listen[], period: Period, kind: RankingKind, now = new Date()) {
  const start = period === "all" ? -Infinity
    : new Date(now.getFullYear(), period === "month" ? now.getMonth() : 0, 1).getTime();
  const end = period === "all" ? Infinity
    : new Date(now.getFullYear() + (period === "year" ? 1 : 0), period === "month" ? now.getMonth() + 1 : 0, 1).getTime();
  const groups = new Map<string, { key: string; label: string; detail: string; count: number; track?: TrackMemory }>();
  for (const event of listens) {
    if (!event.counted || event.startedAt < start || event.startedAt >= end) continue;
    const { track } = event;
    const artist = track.albumArtist || track.artist;
    const key = kind === "track" ? trackKey(track) : kind === "artist" ? track.artist : JSON.stringify([artist, track.album]);
    const existing = groups.get(key);
    if (existing) existing.count += 1;
    else groups.set(key, {
      key,
      label: kind === "track" ? track.title : kind === "artist" ? track.artist || t("listening.unknownArtist") : track.album || t("listening.noAlbum"),
      detail: kind === "track" ? track.artist : kind === "album" ? artist : "",
      count: 1,
      track: kind === "track" ? track : undefined,
    });
  }
  return [...groups.values()].sort((a, b) => b.count - a.count || compareText(a.label, b.label));
}

export function rediscoverTracks(listens: Listen[], now = Date.now()) {
  const stats = new Map<string, { track: TrackMemory; last: number; count: number }>();
  for (const { track, startedAt, counted } of listens) {
    const key = trackKey(track);
    const earlier = stats.get(key);
    stats.set(key, {
      track: !earlier || earlier.last < startedAt ? track : earlier.track,
      last: Math.max(startedAt, earlier?.last ?? startedAt),
      count: (earlier?.count ?? 0) + Number(counted),
    });
  }
  return [...stats.values()]
    .filter(({ last, count }) => count >= 2 && last <= now - 30 * 86_400_000)
    .sort((a, b) => b.count - a.count || a.last - b.last);
}

type DiscoveryKind = "unheard" | "previewed" | "overdue" | "lessPlayed";
// 読むたびに、今の言語の文にする
const DISCOVERY_LABELS = Object.fromEntries((["unheard", "previewed", "overdue", "lessPlayed"] as const).map((kind) => [kind, {
  get title() { return t(`discovery.${kind}.title`); },
  get reason() { return t(`discovery.${kind}.reason`); },
}])) as Record<DiscoveryKind, { readonly title: string; readonly reason: string }>;
const DISCOVERY_ORDER: Record<DiscoveryKind, number> = { unheard: 0, previewed: 1, overdue: 2, lessPlayed: 3 };
const DISCOVERY_AGE = 30 * 86_400_000;

type ListeningCandidate<T> = { track: T; kind: DiscoveryKind; count: number; last: number };

// 曲IDが端末とサーバーで変わっていても、同じ音源の履歴としてまとめる。
function listeningCandidates<T extends TrackMemory>(tracks: T[], listens: Listen[], now: number): ListeningCandidate<T>[] {
  const byId = new Set(tracks.map(({ id }) => id));
  const byKey = new Map(tracks.map((track) => [trackKey(track), track.id]));
  const stats = new Map<string, { count: number; last: number }>();
  for (const { track, startedAt, counted } of listens) {
    const id = byKey.get(trackKey(track)) ?? track.id;
    if (!byId.has(id)) continue;
    const previous = stats.get(id);
    stats.set(id, {
      count: (previous?.count ?? 0) + Number(counted),
      last: Math.max(previous?.last ?? startedAt, startedAt),
    });
  }

  return tracks.map((track) => {
    const history = stats.get(track.id);
    let kind: DiscoveryKind = "unheard";
    if (history) {
      if (!history.count) kind = "previewed";
      else if (history.last <= now - DISCOVERY_AGE) kind = "overdue";
      else kind = "lessPlayed";
    }
    return { track, kind, count: history?.count ?? 0, last: history?.last ?? 0 };
  });
}

function compareListeningHistory(a: ListeningCandidate<TrackMemory>, b: ListeningCandidate<TrackMemory>) {
  return DISCOVERY_ORDER[a.kind] - DISCOVERY_ORDER[b.kind] || a.count - b.count || a.last - b.last;
}

export function homeDiscovery<T extends TrackMemory>(tracks: T[], listens: Listen[], now = Date.now()) {
  const candidates = listeningCandidates(tracks, listens, now).sort(compareListeningHistory);
  const first = candidates[0];
  if (!first) return null;
  return {
    title: DISCOVERY_LABELS[first.kind].title,
    tracks: candidates.filter(({ kind }) => kind === first.kind).map(({ track }) => track),
  };
}

export function outsidePlaylist<T extends TrackMemory>(tracks: T[], base: TrackMemory[]): T[] {
  const ids = new Set(base.map(({ id }) => id));
  const keys = new Set(base.map(trackKey));
  return tracks.filter((track) => !keys.has(trackKey(track)) && !ids.has(track.id));
}

type Discovery<T extends TrackMemory> = { track: T; reason: string };

export function discoveryTracks<T extends TrackMemory>(
  base: T[], candidates: T[], listens: Listen[], playlists: readonly string[][], now = Date.now(),
): Discovery<T>[] {
  const baseIds = new Set(base.map((track) => track.id));
  const relatedIds = new Set(playlists.filter((ids) => ids.some((id) => baseIds.has(id))).flat());
  const recent = listens.filter((event) => event.counted && now - event.startedAt <= DISCOVERY_AGE);
  const related = [...base, ...recent.map((event) => event.track)];
  const albums = new Set(related.filter((t) => t.album && !isUnsetLabel(t.album))
    .map((t) => JSON.stringify([t.albumArtist || t.artist, t.album])));
  const artists = new Set(related.map((t) => t.artist).filter((name) => name && !isUnsetLabel(name)));
  const genres = new Set(related.map((t) => t.genre).filter(Boolean));
  return listeningCandidates(outsidePlaylist(candidates, base), listens, now)
    .map((candidate) => {
      const { track } = candidate;
      if (track.album && albums.has(JSON.stringify([track.albumArtist || track.artist, track.album]))) {
        return { ...candidate, priority: 4, relation: t("relation.album", { name: track.album }) };
      }
      if (track.artist && artists.has(track.artist)) {
        return { ...candidate, priority: 3, relation: t("relation.artist", { name: track.artist }) };
      }
      if (relatedIds.has(track.id)) return { ...candidate, priority: 2, relation: t("relation.playlist") };
      if (track.genre && genres.has(track.genre)) return { ...candidate, priority: 1, relation: t("relation.genre", { name: track.genre }) };
      return { ...candidate, priority: 0, relation: undefined };
    })
    .sort((a, b) => compareListeningHistory(a, b) || b.priority - a.priority)
    .map(({ track, kind, relation }) => ({
      track,
      reason: relation ? `${DISCOVERY_LABELS[kind].reason} · ${relation}` : DISCOVERY_LABELS[kind].reason,
    }));
}

export function mixDiscovery<T extends TrackMemory>(base: T[], options: Discovery<T>[]) {
  const queue: T[] = [];
  const added: Discovery<T>[] = [];
  const places = Math.max(1, Math.floor(base.length / 4));
  for (const [index, track] of base.entries()) {
    queue.push(track);
    const option = options[added.length];
    if (option && added.length < places && ((index + 1) % 4 === 0 || index === base.length - 1)) {
      queue.push(option.track);
      added.push(option);
    }
  }
  return { queue, added };
}
