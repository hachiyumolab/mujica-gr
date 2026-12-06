import { inEveryLanguage, t } from "../i18n";
// 復元時は、今ある履歴・選曲・曲順を保ち、持っていないものだけを足す。
import { trackKey, type ListeningProfile, type TrackMemory } from "../listening/listeningData";
import type { LocalPlaylist } from "../qiDrive/client";
import type { BackupPlaylist, DesktopBackup } from "./format";

function appendMemories(current: TrackMemory[], incoming: TrackMemory[]): TrackMemory[] {
  const ids = new Set(current.map((row) => row.id));
  const keys = new Set(current.map(trackKey));
  const added = incoming.filter((row) => {
    const key = trackKey(row);
    if (keys.has(key) || ids.has(row.id)) return false;
    keys.add(key);
    ids.add(row.id);
    return true;
  });
  return added.length ? [...current, ...added] : current;
}

export function mergeBackupProfile(current: ListeningProfile, source: DesktopBackup["profile"]): ListeningProfile {
  const currentList = appendMemories(current.lists["personal-current"], source.lists["personal-current"]);
  const favorites = appendMemories(current.lists["personal-favorites"], source.lists["personal-favorites"]);
  const ids = new Set(current.past.map(({ id }) => id));
  const added = source.past.filter(({ id }) => {
    if (ids.has(id)) return false;
    ids.add(id);
    return true;
  });
  if (currentList === current.lists["personal-current"] && favorites === current.lists["personal-favorites"] && !added.length) {
    return current;
  }
  return {
    revision: current.revision + 1,
    currentSince: currentList.length ? current.currentSince ?? source.currentSince : null,
    lists: { "personal-current": currentList, "personal-favorites": favorites },
    past: added.length ? [...current.past, ...added].sort((a, b) => b.endedAt - a.endedAt) : current.past,
  };
}

type PlaylistPlan = {
  ready: BackupPlaylist[];
  skipped: number;
  pending: { name: string; count: number }[];
};

export function countUnresolvedTracks(backup: DesktopBackup, resolve: (track: TrackMemory) => string | undefined): number {
  const missing = new Set<string>();
  const check = (track: TrackMemory) => {
    if (!resolve(track)) missing.add(trackKey(track));
  };
  for (const { track } of backup.listens) check(track);
  for (const tracks of Object.values(backup.profile.lists)) tracks.forEach(check);
  for (const { tracks } of backup.profile.past) tracks.forEach(check);
  return missing.size;
}

// 復元名の末尾（「（復元）」「（復元 2）」など、すべての言語の言い方）から、番号を読む。無ければ null（1 番目は "1"）
function restoredNumber(name: string): string | null {
  const escape = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  for (const first of inEveryLanguage("backup.restoredSuffix")) {
    if (name.endsWith(escape(first).replace(/\\/g, ""))) return "1";
  }
  for (const nth of inEveryLanguage("backup.restoredSuffixN")) {
    const [before, after] = nth.normalize("NFKC").toLowerCase().split("{n}");
    const match = new RegExp(`${escape(before).replace(/ /g, " ?")}([1-9]\\d*)${escape(after)}$`).exec(name);
    if (match) return match[1];
  }
  return null;
}

function restoredName(name: string, suffix: string): string {
  const tail = suffix === "1" ? t("backup.restoredSuffix") : t("backup.restoredSuffixN", { n: suffix });
  return [...name].slice(0, 200 - [...tail].length).join("") + tail;
}

export function planPlaylistRestore(
  backups: readonly BackupPlaylist[], current: readonly LocalPlaylist[], deviceIds: ReadonlySet<string>,
): PlaylistPlan {
  const nameKey = (name: string) => name.normalize("NFKC").toLowerCase();
  const used = new Set<string>();
  const standalone = new Map<string, Set<string>>();
  const remember = (name: string, ids: string) => {
    const existing = standalone.get(ids) ?? new Set<string>();
    existing.add(name);
    standalone.set(ids, existing);
  };
  for (const row of current) {
    const key = nameKey(row.name);
    // 同名の既存リストはどれも上書きしない。独立リストの曲順一致も覚える。
    used.add(key);
    if (row.remote_id === null) remember(key, JSON.stringify(row.track_ids));
  }
  const plan: PlaylistPlan = { ready: [], skipped: 0, pending: [] };
  for (const row of backups) {
    const missing = row.trackIds.filter((id) => !deviceIds.has(id)).length;
    if (missing) {
      plan.pending.push({ name: row.name, count: missing });
      continue;
    }
    const ids = JSON.stringify(row.trackIds);
    const matches = standalone.get(ids);
    // 復元名に欠番ができても、その後の連番に同じ内容があれば作り直さない。
    let duplicate = matches?.has(nameKey(row.name));
    for (const name of matches ?? []) {
      if (duplicate) break;
      // 復元名の末尾は、どの言語で作ったものでも見分ける（言語を変えたあとの再実行でも、重ねて作らない）
      const number = restoredNumber(name);
      duplicate = number !== null && name === nameKey(restoredName(row.name, number));
    }
    if (duplicate) {
      plan.skipped += 1;
      continue;
    }
    let name = row.name;
    let suffix = 0;
    while (used.has(nameKey(name))) {
      suffix += 1;
      name = restoredName(row.name, String(suffix));
    }
    plan.ready.push({ name, trackIds: row.trackIds });
    used.add(nameKey(name));
    remember(nameKey(name), ids);
  }
  return plan;
}
