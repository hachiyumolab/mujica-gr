import { suggestFolder } from "./libraryData.ts";

// 端末のライブラリとサーバーの曲を、内容のハッシュで比べる（同期の下準備）。
// 同じ内容は同じハッシュになるので、タグや名前が違っても同じ曲として見分けられる。

export type SyncPlan = {
  onlyDevice: string[]; // 端末にだけある（サーバーに送れる候補）
  onlyServer: string[]; // サーバーにだけある
  shared: string[]; // 両方にある
};

// 端末のハッシュの一覧と、サーバーのハッシュの一覧（まだ無い曲は null）から、三つに分ける。
// 同じハッシュが何度出ても一つに数える。サーバーの null は無視する（比べられないため）。
export function planSync(deviceHashes: string[], serverHashes: (string | null)[]): SyncPlan {
  const device = new Set(deviceHashes);
  const server = new Set(serverHashes.filter((h): h is string => h !== null));
  const onlyDevice: string[] = [];
  const shared: string[] = [];
  for (const hash of device) {
    if (server.has(hash)) shared.push(hash);
    else onlyDevice.push(hash);
  }
  const onlyServer = [...server].filter((hash) => !device.has(hash));
  return { onlyDevice, onlyServer, shared };
}

// 端末の曲がサーバーにあるか（要件 F19 の「未アップロード」の印）。
// サーバーの一覧をまだ読めていない・曲のハッシュが分からないときは、分からない（null）にして印を付けない。
export function uploadMark(hash: string | null, serverHashes: Set<string> | null): "pending" | "done" | null {
  if (hash === null || serverHashes === null) return null;
  return serverHashes.has(hash) ? "done" : "pending";
}

// アルバムの同じ判定（アルバムアーティスト＋アルバム名。アルバムアーティストが無ければアーティスト）。
export function albumKeyOf(albumArtist: string | null, artist: string | null, album: string | null): string {
  return `${(albumArtist ?? artist ?? "").trim()}\u0000${(album ?? "").trim()}`;
}

// サーバーの曲から、アルバムごとの送り先のフォルダを決める（そのアルバムの曲が一番多いフォルダ）。
// 同じアルバムの曲がサーバーに無ければ、そのアルバムは載っていない（呼び出し側がルートにする）。
export function uploadFolders(
  serverTracks: { source_path: string; artist: string | null; album_artist: string | null; album: string | null }[],
): Map<string, string> {
  const pathsByAlbum = new Map<string, string[]>();
  for (const track of serverTracks) {
    const key = albumKeyOf(track.album_artist, track.artist, track.album);
    const list = pathsByAlbum.get(key) ?? [];
    list.push(track.source_path);
    pathsByAlbum.set(key, list);
  }
  const folders = new Map<string, string>();
  for (const [key, paths] of pathsByAlbum) {
    folders.set(key, suggestFolder(paths));
  }
  return folders;
}
