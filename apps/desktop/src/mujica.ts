import { invoke, isTauri } from "@tauri-apps/api/core";

import type { PlaylistOperation } from "./playlists";

export type Track = {
  id: string;
  source_path: string;
  title: string | null;
  artist: string | null;
  album: string | null;
  duration_ms: number;
  format: string;
  has_cover: boolean;
  source_missing: boolean;
  updated_at?: string;
  mediaRevision?: number;
};

type TrackPage = { items: Track[]; total: number };

export type SourceEntry = {
  name: string;
  kind: "folder" | "file";
  size: number | null;
};

type SourceFolder = { path: string; entries: SourceEntry[] };

export type ImportJobStatus = "queued" | "running" | "cancelling" | "cancelled" | "completed" | "failed" | "interrupted";
export type JobAction = "cancel" | "resume" | "retry_failures";

export type ImportJob = {
  id: string;
  source_path: string;
  status: ImportJobStatus;
  total: number;
  processed: number;
  imported: number;
  failed: number;
  skipped_links: number;
  error: string | null;
  created_at: string;
  updated_at: string;
  failures: { path: string; code: string; message: string }[];
  failures_truncated: boolean;
};

type Operation =
  | PlaylistOperation
  | { type: "list_history"; limit: number; before_id?: number }
  | { type: "record_history"; track_id: string }
  | { type: "health" }
  | { type: "tracks"; query: string; offset: number }
  | { type: "files"; path: string; quick: boolean }
  | { type: "import"; path: string }
  | { type: "remove" | "candidates" | "rescan"; id: string }
  | { type: "get_track"; id: string; optional?: boolean }
  | { type: "lookup_tracks"; ids: string[] }
  | { type: "relink"; id: string; path: string }
  | { type: "list_import_jobs" }
  | { type: "read_import_job"; id: string }
  | { type: "start_import_job"; path: string }
  | { type: "update_import_job"; id: string; action: JobAction };

export const SERVER_KEY = "mujica-server-url";

export function serverAddress(value: string) {
  const address = value.trim();
  const hint = "http:// または https:// から始まるサーバーのアドレスを入力してください。";
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    throw new Error(hint);
  }
  if (!/^https?:\/\//i.test(address) || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error(hint);
  }
  return url.origin;
}

export function messageFor(error: unknown) {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  return "処理を完了できませんでした。";
}

export function request<T>(baseUrl: string, operation: Operation) {
  if (!isTauri()) {
    return Promise.reject(new Error("実際のサーバーに接続するにはデスクトップアプリを起動してください。"));
  }
  return invoke<T>("mujica_request", { baseUrl, operation });
}

export async function checkServer(baseUrl: string) {
  const result = await request<{ service: string; version: string }>(baseUrl, { type: "health" });
  if (result?.service !== "mujica-server" || typeof result.version !== "string") {
    throw new Error("入力したアドレスでMujicaサーバーを確認できませんでした。");
  }
  return result.version;
}

export async function listTracks(baseUrl: string, query: string, offset: number) {
  const page = await request<TrackPage>(baseUrl, { type: "tracks", query, offset });
  if (!Array.isArray(page?.items) || typeof page.total !== "number") {
    throw new Error("ライブラリの曲一覧を読み取れませんでした。");
  }
  return page;
}

export async function listFiles(baseUrl: string, path: string, quick = false) {
  const folder = await request<SourceFolder>(baseUrl, { type: "files", path, quick });
  if (typeof folder?.path !== "string" || !Array.isArray(folder.entries)) {
    throw new Error("Qi Driveのフォルダ一覧を読み取れませんでした。");
  }
  return folder;
}

export function importTrack(baseUrl: string, path: string) {
  return request<Track>(baseUrl, { type: "import", path });
}

export type CandidateList = {
  items: { path: string; size: number | null; size_matches: boolean; already_registered: boolean }[];
  truncated: boolean;
};

export function getTrack(baseUrl: string, id: string) {
  return request<Track>(baseUrl, { type: "get_track", id });
}

// 同じ曲が何度現れても、曲情報は1回だけ取得する。曲の表示順は呼び出し元が保持する。
export async function lookupTracks(url: string, ids: Iterable<string>, signal?: AbortSignal) {
  const unique = [...new Set(ids)];
  const tracks: Track[] = [];
  for (let start = 0; start < unique.length; start += 100) {
    signal?.throwIfAborted();
    const batch = unique.slice(start, start + 100);
    const response = await request<{ items: Track[] } | null>(url, { type: "lookup_tracks", ids: batch });
    if (response === null) {
      const remaining = unique.slice(start);
      if (remaining.length <= 24) {
        // 旧サーバーで少数の曲を探す場合は、ライブラリ全体の走査を避ける。
        for (let i = 0; i < remaining.length; i += 4) {
          signal?.throwIfAborted();
          const items = await Promise.all(remaining.slice(i, i + 4).map((id) =>
            request<Track | null>(url, { type: "get_track", id, optional: true })));
          for (const item of items) if (item) tracks.push(item);
        }
      } else {
        const needed = new Set(remaining);
        let offset = 0;
        while (needed.size) {
          signal?.throwIfAborted();
          const page = await listTracks(url, "", offset);
          for (const track of page.items) if (needed.delete(track.id)) tracks.push(track);
          offset += page.items.length;
          if (!page.items.length || offset >= page.total) break;
        }
      }
      break;
    }
    if (!Array.isArray(response?.items)) throw new Error("曲情報を読み取れませんでした。");
    tracks.push(...response.items);
  }
  return tracks;
}

export function findCandidates(baseUrl: string, id: string) {
  return request<CandidateList>(baseUrl, { type: "candidates", id });
}

export function rescanTrack(baseUrl: string, id: string) {
  return request<Track>(baseUrl, { type: "rescan", id });
}

export function relinkTrack(baseUrl: string, id: string, path: string) {
  return request<Track>(baseUrl, { type: "relink", id, path });
}

export function removeTrack(baseUrl: string, id: string) {
  return request<null>(baseUrl, { type: "remove", id });
}

export async function listImportJobs(baseUrl: string) {
  const jobs = await request<ImportJob[]>(baseUrl, { type: "list_import_jobs" });
  if (!Array.isArray(jobs)) throw new Error("取り込み履歴を読み取れませんでした。");
  return jobs;
}

export function readImportJob(baseUrl: string, id: string) {
  return request<ImportJob>(baseUrl, { type: "read_import_job", id });
}

export function startImportJob(baseUrl: string, path: string) {
  return request<ImportJob>(baseUrl, { type: "start_import_job", path });
}

export function updateImportJob(baseUrl: string, id: string, action: JobAction) {
  return request<ImportJob>(baseUrl, { type: "update_import_job", id, action });
}

export function mediaUrl(baseUrl: string, track: Track, kind: "audio" | "cover") {
  // サーバーの更新日時は秒単位なので、操作直後は画面側の更新時刻を優先する。
  const revision = track.mediaRevision ?? track.updated_at;
  const path = `${baseUrl}/api/v1/library/tracks/${encodeURIComponent(track.id)}/${kind}`;
  return revision ? `${path}?v=${encodeURIComponent(revision)}` : path;
}

export function formatTime(seconds: number) {
  const whole = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}
