// 端末のプレイリストとサーバーのプレイリストを合わせる。
// つながっているもの（ID で対応づけたもの）は、名前を変えても同じプレイリストとして扱い、重複を作らない。
// 初回だけ名前で対応づける。内容が違えば、更新日時が新しいほうを採用する（古い版は端末に残る）。
import {
  createLocalPlaylist,
  createPlaylist,
  deletePlaylist,
  fetchSyncManifest,
  listLocalPlaylists,
  listLocalTracks,
  renamePlaylist,
  setLocalPlaylistSync,
  setPlaylistTracks,
} from "../qiDrive/client";
import { countUnsentInPlaylists, planPlaylistSync, type LocalPl, type RemotePl } from "./syncPlan";
import { t } from "../i18n";

// 同期の前に、端末のプレイリストにあるサーバー未アップロードの曲の数を数える（読むだけで、何も変えない）。
export async function previewPlaylistSync(baseUrl: string): Promise<number> {
  const [localLists, manifest] = await Promise.all([listLocalPlaylists(), fetchSyncManifest(baseUrl)]);
  const serverHashes = new Set(manifest.tracks.flatMap((t) => (t.content_hash ? [t.content_hash] : [])));
  // 端末の曲の ID は内容のハッシュ
  return countUnsentInPlaylists(
    localLists.map((p) => ({ hashes: p.track_ids })),
    serverHashes,
  );
}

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

  const locals: LocalPl[] = localLists.map((p) => ({
    id: p.id,
    remoteId: p.remote_id,
    name: p.name,
    updatedAt: p.updated_at,
    hashes: p.track_ids,
  }));
  const remotes: RemotePl[] = manifest.playlists.map((p) => ({
    id: p.id,
    name: p.name,
    updatedAt: p.updated_at,
    hashes: p.track_ids.flatMap((id) => {
      const hash = hashById.get(id);
      return hash ? [hash] : [];
    }),
  }));
  const actions = planPlaylistSync(
    locals,
    remotes,
    new Set(localTracks.map((t) => t.id)),
    new Set(idByHash.keys()),
  );

  let createdOnServer = 0;
  let createdOnDevice = 0;
  let pushed = 0;
  let pulled = 0;
  let failed = 0;
  let skipped = 0;
  for (const action of actions) {
    skipped += action.skipped;
    try {
      switch (action.kind) {
        case "createOnServer": {
          // 端末の全部の曲は、そのまま残す（サーバーにない曲は端末だけに残る）
          const created = await createPlaylist(baseUrl, action.local.name);
          const ids = action.hashes.flatMap((h) => {
            const id = idByHash.get(h);
            return id ? [id] : [];
          });
          // 曲の書き込みに失敗したら、作ったばかりの空のプレイリストを消す（残すと、次の同期で空のほうに合わせてしまうことがある）
          const saved = ids.length > 0
            ? await setPlaylistTracks(baseUrl, created.id, ids).catch(async (saveError: unknown) => {
                await deletePlaylist(baseUrl, created.id).catch(() => {});
                throw saveError;
              })
            : created;
          await setLocalPlaylistSync(
            action.local.id,
            saved.id,
            action.local.name,
            action.local.hashes,
            saved.updated_at,
          );
          createdOnServer += 1;
          break;
        }
        case "createOnDevice": {
          const created = await createLocalPlaylist(action.remote.name);
          await setLocalPlaylistSync(
            created.id,
            action.remote.id,
            action.remote.name,
            action.hashes,
            action.remote.updatedAt,
          );
          createdOnDevice += 1;
          break;
        }
        case "pushToServer": {
          // 名前が違えば、サーバーの名前を端末に合わせる。曲は、サーバーにある曲だけを送る
          let saved = { id: action.remote.id, updated_at: action.remote.updatedAt };
          if (action.local.name !== action.remote.name) {
            saved = await renamePlaylist(baseUrl, action.remote.id, action.local.name);
          }
          const ids = action.hashes.flatMap((h) => {
            const id = idByHash.get(h);
            return id ? [id] : [];
          });
          if (ids.length > 0) saved = await setPlaylistTracks(baseUrl, action.remote.id, ids);
          await setLocalPlaylistSync(
            action.local.id,
            action.remote.id,
            action.local.name,
            action.local.hashes,
            saved.updated_at,
          );
          pushed += 1;
          break;
        }
        case "pullToDevice": {
          // サーバーの版で、端末の名前と曲を置き換える（書き換える前の版は端末に残る）
          await setLocalPlaylistSync(
            action.local.id,
            action.remote.id,
            action.remote.name,
            action.hashes,
            action.remote.updatedAt,
          );
          pulled += 1;
          break;
        }
      }
    } catch {
      failed += 1;
    }
  }

  let message = t("psync.summary", { createdOnServer, pushed, createdOnDevice, pulled });
  if (failed > 0) message += t("psync.failedPart", { failed });
  if (skipped > 0) message += t("psync.skippedPart", { skipped });
  return `${message}。`;
}
