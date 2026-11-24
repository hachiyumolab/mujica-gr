import { getTrack, request } from "./mujica";
import type { Track } from "./mujica";

type HistoryEntry = {
  id: number;
  track_id: string;
  played_at: string;
};

export type PlayedTrack = HistoryEntry & { track: Track };
export type HistoryRow = HistoryEntry & { track?: Track };

const PAGE_SIZE = 20;

export async function recordPlayback(url: string, track: Track): Promise<PlayedTrack> {
  const entry = await request<HistoryEntry>(url, { type: "record_history", track_id: track.id });
  return { ...entry, track };
}

export async function loadHistoryPage(url: string, beforeId?: number, previous: HistoryRow[] = []) {
  const entries = await request<HistoryEntry[]>(url, { type: "list_history", limit: PAGE_SIZE, before_id: beforeId });
  if (!Array.isArray(entries)) throw new Error("再生履歴を読み取れませんでした。");

  // 履歴には曲IDだけが含まれる。同じ曲は一度だけ取得し、サーバーへの同時接続を抑える。
  const tracks = new Map<string, Track>();
  for (const row of previous) {
    if (row.track) tracks.set(row.track.id, row.track);
  }
  const missing = [...new Set(entries.map((entry) => entry.track_id))].filter((id) => !tracks.has(id));
  for (let offset = 0; offset < missing.length; offset += 4) {
    const batch = missing.slice(offset, offset + 4);
    const results = await Promise.allSettled(batch.map((id) => getTrack(url, id)));
    for (const result of results) {
      if (result.status === "fulfilled") tracks.set(result.value.id, result.value);
    }
  }
  const rows: HistoryRow[] = entries.map((entry) => ({ ...entry, track: tracks.get(entry.track_id) }));
  return { rows, hasMore: entries.length === PAGE_SIZE };
}
