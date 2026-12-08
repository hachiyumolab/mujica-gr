// 端末の間の同期の、計算だけの部分。
// 端末の記録（お気に入り・スター付き・過去のリスト・再生の記録）を小さな項目に分け、
// 前回の同期との差を「変更」として送り、ほかの端末の変更を取り込む。
// 書き込みの入口（印の付け外し、再生の記録、復元、履歴の消去）は変えず、差から変更を見つける。
import { trackKey, type Listen, type ListeningProfile, type PastList, type PersonalListId, type TrackMemory } from "./listeningData";

export type SyncKind = "like" | "star" | "order" | "past" | "since" | "listen";
export type SyncRecord = { kind: SyncKind; key: string; value: unknown; at: number };

// sig は中身が変わったかを見分ける短い印（null は「外した」）。at は操作した時刻。dirty はまだ送っていないもの
type Entry = { sig: string | null; at: number; dirty: boolean };
export type SyncState = { seq: number; started: boolean; entries: Record<string, Entry> };

export function emptySyncState(): SyncState {
  return { seq: 0, started: false, entries: {} };
}

const LISTS = [["like", "personal-current"], ["star", "personal-favorites"]] as const satisfies readonly (readonly [SyncKind, PersonalListId])[];

type Local = { kind: SyncKind; key: string; sig: string; value: unknown };
const entryId = (kind: SyncKind, key: string) => `${kind}\n${key}`;

function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return `${text.length}:${h >>> 0}`;
}

function localRecords(profile: ListeningProfile, listens: Iterable<Listen>): Map<string, Local> {
  const records = new Map<string, Local>();
  const add = (kind: SyncKind, key: string, sig: string, value: unknown) => records.set(entryId(kind, key), { kind, key, sig, value });
  for (const [kind, list] of LISTS) {
    const keys = profile.lists[list].map((track) => {
      add(kind, trackKey(track), "1", track);
      return trackKey(track);
    });
    if (keys.length) add("order", kind, hash(keys.join("\n")), keys);
  }
  for (const past of profile.past) add("past", past.id, "1", past);
  if (profile.currentSince !== null) add("since", "current", String(profile.currentSince), { at: profile.currentSince });
  for (const { id, track, startedAt, counted } of listens) add("listen", id, counted ? "1" : "0", { track, startedAt, counted });
  return records;
}

// 前回から変わった項目に、操作した時刻を付ける。
// 同期を始める前からあったものは時刻を 0 にする（ほかの端末で後から外したものを、よみがえらせない）
export function detectChanges(state: SyncState, profile: ListeningProfile, listens: Iterable<Listen>, now: number): SyncState {
  const records = localRecords(profile, listens);
  const entries = { ...state.entries };
  const at = state.started ? now : 0;
  for (const [id, record] of records) {
    if (entries[id]?.sig !== record.sig) entries[id] = { sig: record.sig, at, dirty: true };
  }
  for (const [id, entry] of Object.entries(entries)) {
    if (entry.sig !== null && !records.has(id)) entries[id] = { sig: null, at, dirty: true };
  }
  return { seq: state.seq, started: true, entries };
}

export function pendingChanges(state: SyncState, profile: ListeningProfile, listens: Iterable<Listen>): SyncRecord[] {
  const records = localRecords(profile, listens);
  return Object.entries(state.entries).flatMap(([id, entry]) => {
    if (!entry.dirty) return [];
    const split = id.indexOf("\n");
    return [{ kind: id.slice(0, split) as SyncKind, key: id.slice(split + 1), value: entry.sig === null ? null : records.get(id)?.value ?? null, at: entry.at }];
  });
}

// 送り終えた変更の印を外す。送っている間にもう一度変わったものは残す
export function acknowledge(state: SyncState, sent: SyncState, records: SyncRecord[]): SyncState {
  const entries = { ...state.entries };
  for (const { kind, key } of records) {
    const id = entryId(kind, key);
    const now = entries[id];
    const then = sent.entries[id];
    if (now && then && now.sig === then.sig && now.at === then.at) entries[id] = { ...now, dirty: false };
  }
  return { ...state, entries };
}

export type Applied = {
  state: SyncState;
  profile: ListeningProfile; // 変わらなければ、渡されたものそのまま
  put: Listen[];
  remove: string[];
};

// ほかの端末の変更を取り込む。こちらに、まだ送っていないより新しい操作がある項目は、そのままにする
export function applyRemote(
  state: SyncState, profile: ListeningProfile, listens: Listen[], changes: SyncRecord[], scope: string,
): Applied {
  const accepted = changes.filter(({ kind, key, at }) => {
    const entry = state.entries[entryId(kind, key)];
    return !(entry?.dirty && entry.at > at);
  });
  const lists = { "personal-current": [...profile.lists["personal-current"]], "personal-favorites": [...profile.lists["personal-favorites"]] };
  let past = profile.past;
  let currentSince = profile.currentSince;
  let changed = false;
  const events = new Map(listens.map((listen) => [listen.id, listen]));
  const put = new Map<string, Listen>();
  const remove = new Set<string>();
  const orders = new Map<SyncKind, string[]>();

  for (const { kind, key, value } of accepted) {
    if (kind === "like" || kind === "star") {
      const list = kind === "like" ? "personal-current" : "personal-favorites";
      const index = lists[list].findIndex((track) => trackKey(track) === key);
      if (value === null && index >= 0) { lists[list].splice(index, 1); changed = true; }
      if (value !== null && index < 0) { lists[list].push(value as TrackMemory); changed = true; }
    } else if (kind === "order") {
      if (Array.isArray(value)) orders.set(key as SyncKind, value as string[]);
    } else if (kind === "past") {
      const exists = past.some((row) => row.id === key);
      if (value === null && exists) { past = past.filter((row) => row.id !== key); changed = true; }
      if (value !== null && !exists) { past = [...past, value as PastList].sort((a, b) => b.endedAt - a.endedAt); changed = true; }
    } else if (kind === "since") {
      const next = (value as { at: number } | null)?.at ?? null;
      if (next !== currentSince) { currentSince = next; changed = true; }
    } else if (value === null) {
      if (events.delete(key)) remove.add(key);
      put.delete(key);
    } else {
      const incoming = value as Omit<Listen, "id" | "scope">;
      const current = events.get(key);
      if (current && (current.counted || !incoming.counted)) continue;
      const next = { ...(current ?? incoming), id: key, scope, counted: incoming.counted };
      events.set(key, next);
      put.set(key, next);
    }
  }
  // 並びは、項目がそろってから合わせる。相手の知らない曲は、後ろに今の順で残す
  for (const [kind, list] of LISTS) {
    const order = orders.get(kind);
    if (!order) continue;
    const place = new Map(order.map((key, i) => [key, i]));
    const sorted = [...lists[list]].sort((a, b) => (place.get(trackKey(a)) ?? order.length) - (place.get(trackKey(b)) ?? order.length));
    if (sorted.some((track, i) => track !== lists[list][i])) { lists[list] = sorted; changed = true; }
  }

  const next = changed ? { revision: profile.revision + 1, currentSince, lists, past } : profile;
  const records = localRecords(next, events.values());
  const entries = { ...state.entries };
  for (const { kind, key, at } of accepted) {
    const id = entryId(kind, key);
    entries[id] = { sig: records.get(id)?.sig ?? null, at, dirty: false };
  }
  // 取り込みで並びが変わった分は、こちらの操作ではないので、送り返さない
  for (const [kind] of LISTS) {
    const id = entryId("order", kind);
    const entry = entries[id];
    if (changed && !entry?.dirty) entries[id] = { sig: records.get(id)?.sig ?? null, at: entry?.at ?? 0, dirty: false };
  }
  return { state: { ...state, entries }, profile: next, put: [...put.values()], remove: [...remove] };
}
