import type { SourceEntry, Track } from "./mujica";

const demos = [
  { title: "街灯がともる頃", album: "帰り道", notes: [57, 60, 64, 67, 64, 60, 55, 57] },
  { title: "雨上がりのホーム", album: "帰り道", notes: [60, 64, 67, 72, 71, 67, 64, 62] },
  { title: "明け方の窓", album: "朝のスケッチ", notes: [53, 57, 60, 65, 64, 60, 57, 55] },
  { title: "遠くの波", album: "朝のスケッチ", notes: [55, 62, 65, 69, 67, 65, 62, 57] },
];

const duration = 16;

export const demoTracks: Track[] = demos.map(({ title, album }, index) => ({
  id: `demo-${index}`,
  source_path: `デモ音源/${album}/${title}.wav`,
  title,
  artist: "Mujic@ GR デモ",
  album,
  duration_ms: duration * 1000,
  format: "WAV",
  has_cover: false,
  source_missing: false,
}));

export function demoFiles(path: string) {
  const entries = new Map<string, SourceEntry>();
  const prefix = path ? `${path}/` : "";
  for (const track of demoTracks) {
    if (!track.source_path.startsWith(prefix)) continue;
    const [name, child] = track.source_path.slice(prefix.length).split("/");
    entries.set(name, { name, kind: child ? "folder" : "file", size: null });
  }
  return { path, entries: [...entries.values()] };
}

// ネット接続なしで再生できる短いデモ音源を、PCM形式のWAVとして生成する。
export function demoAudio(id: string) {
  const melody = demos[Number(id.split("-")[1])].notes;
  const rate = 22050;
  const sampleCount = duration * rate;
  const bytes = new ArrayBuffer(44 + sampleCount * 2);
  const view = new DataView(bytes);
  for (const [offset, label] of [[0, "RIFF"], [8, "WAVE"], [12, "fmt "], [36, "data"]] as const) {
    [...label].forEach((character, index) => view.setUint8(offset + index, character.charCodeAt(0)));
  }
  view.setUint32(4, bytes.byteLength - 8, true);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  view.setUint32(40, sampleCount * 2, true);

  for (let i = 0; i < sampleCount; i++) {
    const time = i / rate;
    const beat = Math.floor(time * 2);
    const position = time - beat / 2;
    const frequency = 440 * 2 ** ((melody[beat % melody.length] - 69) / 12);
    const angle = 2 * Math.PI * frequency * position;
    const envelope = Math.min(position * 70, 1) * Math.exp(-position * 5);
    const fade = Math.min(1, (duration - time) * 3);
    const sample = (Math.sin(angle) + 0.22 * Math.sin(angle * 2)) * envelope * fade;
    view.setInt16(44 + i * 2, Math.round(sample * 5500), true);
  }
  return URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
}
