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
