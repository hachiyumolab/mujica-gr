// 端末バックアップの形式。保存対象を明示し、ファイル全体を検証してから復元する。
import { THEME_CHOICES } from "../themes";
import { t } from "../i18n";
import { SMART_CAPS_GB } from "../library/smartDownload";
import { ZOOM_MIN, ZOOM_MAX } from "../zoom";
import { LIMIT_BREAK_INTENSITY, MIN_DOPAGAKI_INTENSITY } from "../dopagakiSpace";
import type { Listen, ListeningProfile, PastList, TrackMemory } from "../listening/listeningData";

export const BACKUP_FORMAT = "mujica-desktop";
// 名前を変える前（Mujic@ GR の時代）のバックアップも読めるようにする。書き出すときは新しい名前
const LEGACY_BACKUP_FORMATS: readonly string[] = ["mujica-gr-desktop"];
export const BACKUP_LIMIT_BYTES = 64 * 1024 * 1024;
const badBackup = () => t("backup.bad");

function requireValue(condition: unknown): asserts condition {
  if (!condition) throw new Error(badBackup());
}

function object(value: unknown): Record<string, unknown> {
  requireValue(value !== null && typeof value === "object" && !Array.isArray(value));
  return value as Record<string, unknown>;
}

function string(value: unknown, max = 16384): string {
  requireValue(typeof value === "string" && value.length <= max);
  return value;
}

function id(value: unknown): string {
  const text = string(value, 256);
  requireValue(text.trim().length > 0);
  return text;
}

function date(value: unknown): number {
  requireValue(typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value < 8.64e15);
  return value;
}

function bool(value: unknown): boolean {
  requireValue(typeof value === "boolean");
  return value;
}

function list<T>(value: unknown, max: number, validate: (entry: unknown) => T): T[] {
  requireValue(Array.isArray(value) && value.length <= max);
  return value.map(validate);
}

function memory(value: unknown): TrackMemory {
  const row = object(value);
  return {
    id: id(row.id),
    title: string(row.title),
    artist: string(row.artist),
    album: string(row.album),
    albumArtist: row.albumArtist === undefined ? undefined : string(row.albumArtist),
    genre: row.genre === undefined ? undefined : string(row.genre),
    contentHash: row.contentHash === undefined ? undefined : id(row.contentHash),
  };
}

function pastList(value: unknown): PastList {
  const row = object(value);
  const startedAt = date(row.startedAt);
  const endedAt = date(row.endedAt);
  requireValue(startedAt <= endedAt);
  return { id: id(row.id), startedAt, endedAt, tracks: list(row.tracks, 100000, memory) };
}

export type BackupListen = Omit<Listen, "scope">;
function listenOf(value: unknown): BackupListen {
  const row = object(value);
  return { id: id(row.id), startedAt: date(row.startedAt), counted: bool(row.counted), track: memory(row.track) };
}

export type BackupPlaylist = { name: string; trackIds: string[] };
function playlistOf(value: unknown): BackupPlaylist {
  const row = object(value);
  const name = string(row.name, 400).trim();
  requireValue(name.length > 0 && [...name].length <= 200);
  return { name, trackIds: [...new Set(list(row.trackIds, 100000, id))] };
}

function fields(value: string) {
  return object(JSON.parse(value));
}

function numeric(value: string, min: number, max: number) {
  return value.trim() !== "" && Number.isFinite(Number(value)) && Number(value) >= min && Number(value) <= max;
}

// 接続先、キャッシュ、未送信の編集は含めない。キーを列挙して、それぞれの値を確かめる。
const validators = {
  "mujica.theme": (value: string) => {
    if (["light", "dark", "latte", "terminal", "ocean", "forest"].includes(value)) return true;
    const { theme, appearance } = fields(value);
    return THEME_CHOICES.some((choice) => choice === theme) && ["light", "dark", "system"].some((tone) => tone === appearance);
  },
  "mujica.zoom": (value: string) => numeric(value, ZOOM_MIN, ZOOM_MAX),
  "mujica.playerArtworkBackground": (value: string) => value === "on" || value === "off",
  "mujica.playbackPreferences": (value: string) => {
    const { transition, remix, normalize } = fields(value);
    return typeof transition === "boolean" && typeof normalize === "boolean" && (remix === undefined || typeof remix === "boolean");
  },
  "mujica.volume": (value: string) => numeric(value, 0, 1),
  "mujica.playMode": (value: string) => {
    const { shuffle, repeat } = fields(value);
    return typeof shuffle === "boolean" && ["off", "one", "all"].some((mode) => mode === repeat);
  },
  "mujica.dopagaki": (value: string) => {
    if (value === "normal" || value === "extra" || value === "off") return true;
    const { enabled, intensity } = fields(value);
    return typeof enabled === "boolean" && typeof intensity === "number" &&
      intensity >= MIN_DOPAGAKI_INTENSITY && intensity <= LIMIT_BREAK_INTENSITY;
  },
  "mujica.updateCheck": (value: string) => value === "on" || value === "off",
  "mujica.streamQuality": (value: string) => value === "original" || value === "standard" || value === "saver",
  "mujica.downloadPreferences": (value: string) => {
    const { quality, smart, smartCapGb } = fields(value);
    return ["original", "standard", "saver"].some((level) => level === quality) &&
      typeof smart === "boolean" && SMART_CAPS_GB.some((cap) => cap === smartCapGb);
  },
};
type PreferenceKey = keyof typeof validators;
export type BackupPreferences = Partial<Record<PreferenceKey, string>>;
export const BACKUP_PREFERENCE_KEYS = Object.keys(validators) as PreferenceKey[];

export type BackupLibrary = "server" | "device" | "demo";
export type DesktopBackup = {
  format: typeof BACKUP_FORMAT;
  version: 1;
  createdAt: number;
  library: BackupLibrary;
  preferences: BackupPreferences;
  profile: Omit<ListeningProfile, "revision">;
  listens: BackupListen[];
  playlists: BackupPlaylist[];
};

export function backupLibrary(scope: string): BackupLibrary {
  return scope.startsWith("server:") ? "server" : scope === "demo" ? "demo" : "device";
}

export function parseBackup(text: string): DesktopBackup {
  try {
    const value = object(JSON.parse(text));
    requireValue(value.format === BACKUP_FORMAT || LEGACY_BACKUP_FORMATS.includes(value.format as string));
    if (value.version !== 1) throw new Error(t("backup.unsupportedVersion"));
    const { library } = value;
    requireValue(library === "server" || library === "device" || library === "demo");
    const rawPreferences = object(value.preferences);
    const preferences: BackupPreferences = {};
    for (const key of BACKUP_PREFERENCE_KEYS) {
      if (!Object.prototype.hasOwnProperty.call(rawPreferences, key)) continue;
      const stored = string(rawPreferences[key], 4096);
      requireValue(validators[key](stored));
      preferences[key] = stored;
    }

    const profile = object(value.profile);
    const lists = object(profile.lists);
    return {
      format: BACKUP_FORMAT,
      version: 1,
      createdAt: date(value.createdAt),
      library,
      preferences,
      profile: {
        currentSince: profile.currentSince === null ? null : date(profile.currentSince),
        lists: {
          "personal-current": list(lists["personal-current"], 100000, memory),
          "personal-favorites": list(lists["personal-favorites"], 100000, memory),
        },
        past: list(profile.past, 10000, pastList),
      },
      listens: list(value.listens, 500000, listenOf),
      playlists: list(value.playlists, 10000, playlistOf),
    };
  } catch (error) {
    if (error instanceof Error && error.message === t("backup.unsupportedVersion")) throw error;
    throw new Error(badBackup());
  }
}
