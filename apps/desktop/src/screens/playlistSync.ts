// 端末のプレイリストとサーバーのプレイリストを合わせる。
// 片方にだけある名前は、もう一方に作る（相手にある曲だけ入れる）。同じ名前は統合せず、どちらも変えない。
import {
  createLocalPlaylist,
  createPlaylist,
  fetchSyncManifest,
  listLocalPlaylists,
  listLocalTracks,
  setLocalPlaylistTracks,
  setPlaylistTracks,
} from "../qiDrive/client";
import { planPlaylists } from "./syncPlan";

// 同期の結果の文を返す。
export async function syncPlaylists(baseUrl: string): Promise<string> {
  const [localLists, localTracks, manifest] = await Promise.all([
    listLocalPlaylists(),
    listLocalTracks(""),
    fetchSyncManifest(baseUrl),
  ]);
  // サーバーの曲 ID ⇄ 内容のハッシュ（端末の曲の ID は、そのまま内容のハッシュ）
  const hashById = new Map<string, string>();
  const idByHash = new Map<string, string>();
  for (const track of manifest.tracks) {
    if (track.content_hash === null) continue;
    hashById.set(track.id, track.content_hash);
    if (!idByHash.has(track.content_hash)) idByHash.set(track.content_hash, track.id);
  }

  const plan = planPlaylists(
    localLists.map((p) => ({ name: p.name, hashes: p.track_ids })),
    manifest.playlists.map((p) => ({
      name: p.name,
      hashes: p.track_ids.flatMap((id) => {
        const hash = hashById.get(id);
        return hash ? [hash] : [];
      }),
    })),
    new Set(localTracks.map((t) => t.id)),
    new Set(idByHash.keys()),
  );

  let madeOnServer = 0;
  let madeOnDevice = 0;
  let failed = 0;
  for (const list of plan.toServer) {
    try {
      const created = await createPlaylist(baseUrl, list.name);
      const ids = list.hashes.flatMap((h) => {
        const id = idByHash.get(h);
        return id ? [id] : [];
      });
      if (ids.length > 0) await setPlaylistTracks(baseUrl, created.id, ids);
      madeOnServer += 1;
    } catch {
      failed += 1;
    }
  }
  for (const list of plan.toDevice) {
    try {
      const created = await createLocalPlaylist(list.name);
      if (list.hashes.length > 0) await setLocalPlaylistTracks(created.id, list.hashes);
      madeOnDevice += 1;
    } catch {
      failed += 1;
    }
  }

  const skipped = [...plan.toServer, ...plan.toDevice].reduce((n, list) => n + list.skipped, 0);
  let message = `サーバーへ ${madeOnServer} 件、端末へ ${madeOnDevice} 件のプレイリストを作りました`;
  if (failed > 0) message += `（${failed} 件は失敗）`;
  if (skipped > 0) message += `。相手にない曲 ${skipped} 曲は入れていません`;
  if (plan.sameName.length > 0) message += `。同じ名前の ${plan.sameName.length} 件は統合せず、そのまま残しました`;
  return `${message}。`;
}
