// スマートダウンロード（F26）を動かす、画面には何も出さない部品。
//   ・再生を始めて 10 秒たったら、再生キューの次の 3 曲のうち、まだ保存していない曲を 1 曲ずつ保存する（自動で保存した曲として記録）
//   ・保存したあとと、オンにしたとき・つながったときに、聴かなくなった自動の保存を消す（決め方は smartDownload.ts の planEviction）
// 再生位置（1 秒ごとに変わる）を見張るので、ライブラリの画面全体が毎秒描き直されないよう、ここに分けている。
import { useEffect, useRef } from "react";
import { usePlayer, usePlayerLive } from "../player/PlayerContext";
import { deleteOffline, downloadTrack } from "../qiDrive/client";
import {
  PREFETCH_AFTER_SEC,
  PREFETCH_AHEAD,
  PROTECT_AHEAD,
  planEviction,
  planPrefetch,
  type DownloadQuality,
  type SavedEntry,
} from "./smartDownload";

type Props = {
  enabled: boolean; // 設定のスマートダウンロード
  online: boolean; // サーバーにつながっているか
  baseUrl: string;
  quality: DownloadQuality;
  capBytes: number;
  entries: SavedEntry[]; // 保存した曲（サーバーの曲 ID）
  serverIdOf: (trackId: string) => string | null; // 一覧の曲 ID → サーバーの曲 ID（サーバーに無い曲は null）
  lastListenAt: (serverId: string) => number | undefined; // 最後に聴いた時刻（ミリ秒）
  protectedTrackIds: () => string[]; // 消さない曲（お気に入り・スター付きの曲。一覧の曲 ID）
  busy: () => boolean; // 自分で押した一括ダウンロードの途中か（その間は自動の保存を待つ）
  onChanged: () => Promise<void>; // 保存・削除のあと、保存した曲の一覧を読み直す
};

export function SmartDownloader(props: Props) {
  const player = usePlayer();
  const { elapsed } = usePlayerLive();
  const latest = useRef(props);
  latest.current = props;
  const playerRef = useRef(player);
  playerRef.current = player;
  const running = useRef(false); // 自動の保存・削除の途中か（同時には 1 つだけ）

  // 聴かなくなった自動の保存を消す（つながっていないときは消さない：オフラインの間は、保存した曲しか聴けないため）
  async function evict() {
    const p = latest.current;
    if (!p.enabled || !p.online) return;
    const queueIds = [playerRef.current.current?.id, ...playerRef.current.upcoming().slice(0, PROTECT_AHEAD).map((u) => u.item.id)];
    const protectedIds = new Set(
      [...queueIds, ...p.protectedTrackIds()].flatMap((id) => (id ? [p.serverIdOf(id)] : [])).filter((id): id is string => !!id),
    );
    const remove = planEviction({ entries: p.entries, lastListenAt: p.lastListenAt, protectedIds, now: Date.now(), capBytes: p.capBytes });
    if (!remove.length) return;
    for (const id of remove) await deleteOffline(id).catch(() => {});
    await p.onChanged();
  }

  // 先に保存する（1 曲ずつ。自分で押した一括ダウンロードの途中なら、今回は見送る）
  async function prefetch() {
    if (running.current) return;
    const p = latest.current;
    if (!p.enabled || !p.online || !p.baseUrl || p.busy()) return;
    const upcoming = playerRef.current.upcoming().slice(0, PREFETCH_AHEAD).map((u) => p.serverIdOf(u.item.id));
    const targets = planPrefetch(upcoming, new Set(p.entries.map((e) => e.id)));
    running.current = true;
    try {
      for (const id of targets) {
        const now = latest.current;
        if (!now.enabled || !now.online || now.busy()) break;
        try {
          await downloadTrack(now.baseUrl, id, { quality: now.quality, origin: "smart" });
        } catch {
          // 自動の保存は、失敗しても知らせない（次の機会にまた試す）
        }
      }
      if (targets.length) await latest.current.onChanged();
      await evict();
    } finally {
      running.current = false;
    }
  }

  // 再生を始めて 10 秒たったら（曲が変わるたびに）、先に保存する
  const readyKey = player.current && player.isPlaying && elapsed >= PREFETCH_AFTER_SEC ? player.current.id : null;
  useEffect(() => {
    if (readyKey && props.enabled && props.online) void prefetch();
  }, [readyKey, props.enabled, props.online]);

  // オンにしたとき・つながったときに、聴かなくなった自動の保存を消す
  useEffect(() => {
    if (!props.enabled || !props.online || running.current) return;
    running.current = true;
    void evict().finally(() => {
      running.current = false;
    });
  }, [props.enabled, props.online, props.capBytes]);

  return null;
}
