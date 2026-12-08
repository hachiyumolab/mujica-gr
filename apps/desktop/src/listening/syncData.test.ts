import assert from "node:assert/strict";
import test from "node:test";
import { emptyProfile, type Listen, type ListeningProfile, type TrackMemory } from "./listeningData";
import { acknowledge, applyRemote, detectChanges, emptySyncState, pendingChanges, type SyncRecord, type SyncState } from "./syncData";

const track = (id: string): TrackMemory => ({ id, title: id, artist: "歌手", album: "アルバム" });

// サーバーの決まりを小さくしたもの：新しい操作が勝つ
function server() {
  const rows = new Map<string, SyncRecord & { seq: number }>();
  let seq = 0;
  return (since: number, changes: SyncRecord[]) => {
    const kept: SyncRecord[] = [];
    for (const change of changes) {
      const id = `${change.kind} ${change.key}`;
      const current = rows.get(id);
      if (!current || change.at > current.at) rows.set(id, { ...structuredClone(change), seq: ++seq });
      else kept.push(current);
    }
    const out = [...rows.values()].filter((row) => row.seq > since);
    return { seq, changes: structuredClone([...out, ...kept.filter((row) => !out.includes(row as never))]) };
  };
}

function device(exchange: ReturnType<typeof server>) {
  const d = {
    profile: emptyProfile() as ListeningProfile,
    listens: new Map<string, Listen>(),
    state: emptySyncState() as SyncState,
    sync(now: number) {
      d.state = detectChanges(d.state, d.profile, d.listens.values(), now);
      const sent = d.state;
      const changes = pendingChanges(sent, d.profile, d.listens.values());
      const response = exchange(sent.seq, changes);
      const result = applyRemote(acknowledge(d.state, sent, changes), d.profile, [...d.listens.values()], response.changes, "s");
      d.state = { ...result.state, seq: response.seq };
      d.profile = result.profile;
      for (const id of result.remove) d.listens.delete(id);
      for (const row of result.put) d.listens.set(row.id, row);
    },
    like(...ids: string[]) {
      d.profile = { ...d.profile, lists: { ...d.profile.lists, "personal-current": ids.map(track) } };
    },
    get liked() { return d.profile.lists["personal-current"].map((t) => t.id); },
  };
  return d;
}

test("最初の同期は両方を足し合わせ、その後の付け外しと並びが伝わる", () => {
  const exchange = server();
  const phone = device(exchange);
  const pc = device(exchange);
  phone.like("a", "b");
  pc.like("c");
  phone.sync(10);
  pc.sync(20);
  phone.sync(30);
  assert.deepEqual([...phone.liked].sort(), ["a", "b", "c"]);
  assert.deepEqual([...pc.liked].sort(), ["a", "b", "c"]);

  phone.like("c", "a"); // b を外して並べ替える
  phone.sync(40);
  pc.sync(50);
  assert.deepEqual(pc.liked, ["c", "a"]);
  phone.sync(60);
  assert.deepEqual(phone.liked, ["c", "a"]);
});

test("ほかの端末で外した曲は、同期を始める前の端末からよみがえらない", () => {
  const exchange = server();
  const phone = device(exchange);
  phone.like("a");
  phone.sync(10);
  phone.like();
  phone.sync(20);
  const pc = device(exchange);
  pc.like("a", "b");
  pc.sync(30);
  assert.deepEqual(pc.liked, ["b"]);
});

test("圏外で操作した分は、新しいほうが残る", () => {
  const exchange = server();
  const phone = device(exchange);
  const pc = device(exchange);
  phone.like("a");
  phone.sync(1);
  pc.sync(2);
  pc.like(); // 先に外す（まだ送れない）
  pc.state = detectChanges(pc.state, pc.profile, [], 10);
  phone.like();
  phone.sync(11);
  phone.like("a"); // 後から付け直す
  phone.sync(20);
  pc.sync(30);
  assert.deepEqual(pc.liked, ["a"]);
});

test("再生の記録は合わさり、聴いた印と履歴の消去も伝わる", () => {
  const exchange = server();
  const phone = device(exchange);
  const pc = device(exchange);
  const listen: Listen = { id: "x", scope: "s", track: track("a"), startedAt: 5, counted: false };
  phone.listens.set("x", listen);
  phone.sync(10);
  pc.sync(11);
  assert.equal(pc.listens.get("x")?.counted, false);
  phone.listens.set("x", { ...listen, counted: true });
  phone.sync(12);
  pc.sync(13);
  assert.equal(pc.listens.get("x")?.counted, true);
  pc.listens.clear();
  pc.sync(14);
  phone.sync(15);
  assert.equal(phone.listens.size, 0);
});

test("何も変わっていなければ、何も送らない", () => {
  const exchange = server();
  const phone = device(exchange);
  phone.like("a");
  phone.sync(10);
  phone.sync(20);
  assert.deepEqual(pendingChanges(detectChanges(phone.state, phone.profile, [], 30), phone.profile, []), []);
});
