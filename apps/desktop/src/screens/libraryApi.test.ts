// デモの窓口（端末の中だけで動くライブラリ）のテスト。実行: npm test
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { demoApi, resetDemo, serverApi } from "./libraryApi.ts";

beforeEach(() => resetDemo());

test("デモの一覧：検索語で絞り、ページング（offset・limit）で切り出す", async () => {
  const all = await demoApi.listTracks("", 100, 0);
  assert.equal(all.total, 6);
  const page = await demoApi.listTracks("", 2, 2);
  assert.equal(page.items.length, 2);
  assert.equal(page.items[0].id, "demo-3");
  const hits = await demoApi.listTracks("灰色", 100, 0);
  assert.deepEqual(hits.items.map((t) => t.id), ["demo-3", "demo-4"]);
});

test("デモのプレイリスト：作成と名前の検査（空は拒否）", async () => {
  await assert.rejects(demoApi.createPlaylist("   "));
  const created = await demoApi.createPlaylist(" 夕方 ");
  assert.equal(created.name, "夕方");
  assert.deepEqual(created.track_ids, []);
  const lists = await demoApi.listPlaylists();
  assert.equal(lists.length, 3);
});

test("デモのプレイリスト：存在しない曲は入れられない。並びはそのまま保存", async () => {
  await assert.rejects(demoApi.setPlaylistTracks("demo-morning", ["nope"]));
  const saved = await demoApi.setPlaylistTracks("demo-morning", ["demo-4", "demo-2"]);
  assert.deepEqual(saved.track_ids, ["demo-4", "demo-2"]);
});

test("デモの曲を外すと、プレイリストからも外れる。削除したプレイリストは戻らない", async () => {
  await demoApi.removeTrack("demo-2");
  const lists = await demoApi.listPlaylists();
  assert.deepEqual(lists.find((p) => p.id === "demo-morning")?.track_ids, ["demo-4"]);
  assert.equal((await demoApi.listTracks("", 100, 0)).total, 5);
  await demoApi.deletePlaylist("demo-night");
  assert.equal((await demoApi.listPlaylists()).length, 1);
});

test("曲を入れて作成する：曲順を保ち、無効な曲があれば空のリストを残さない", async () => {
  await assert.rejects(demoApi.createPlaylist("失敗", ["demo-2", "nope"]));
  assert.equal((await demoApi.listPlaylists()).length, 2);
  const ids = ["demo-4", "demo-2"];
  const created = await demoApi.createPlaylist("成功", ids);
  assert.deepEqual((await demoApi.listPlaylists()).find((p) => p.id === created.id)?.track_ids, ids);
});

test("サーバーで曲の保存に失敗したら、今回作成したリストを削除する", async (t) => {
  const calls: Array<[string, object]> = [];
  const saveError = new Error("曲が見つかりません");
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      __TAURI_INTERNALS__: {
        async invoke(command: string, args: object) {
          calls.push([command, args]);
          if (command === "mujica_create_playlist") return { id: "new", name: "追加" };
          if (command === "mujica_set_playlist_tracks") throw saveError;
        },
      },
    },
  });
  t.after(() => {
    if (previousWindow) Object.defineProperty(globalThis, "window", previousWindow);
    else Reflect.deleteProperty(globalThis, "window");
  });
  const baseUrl = "http://localhost";
  await assert.rejects(serverApi(baseUrl).createPlaylist("追加", ["missing"]), saveError);
  assert.deepEqual(calls.map(([command]) => command), [
    "mujica_create_playlist",
    "mujica_set_playlist_tracks",
    "mujica_delete_playlist",
  ]);
  assert.deepEqual(calls[2][1], { baseUrl, id: "new" });
});
