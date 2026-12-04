import assert from "node:assert/strict";
import test from "node:test";
import {
  canGoBack,
  canGoForward,
  currentOf,
  goBack,
  goForward,
  historyActionOf,
  HISTORY_MAX,
  newHistory,
  pushPage,
  removePages,
  replacePage,
} from "./navHistory";

const same = (a: string, b: string) => a === b;
const key = (over: Partial<Parameters<typeof historyActionOf>[0]>) =>
  historyActionOf({ key: "", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...over });

test("履歴：最初は戻れも進めもしない", () => {
  const h = newHistory("home");
  assert.equal(currentOf(h), "home");
  assert.equal(canGoBack(h), false);
  assert.equal(canGoForward(h), false);
});

test("履歴：ページを移ると戻れる。戻ると進める", () => {
  let h = newHistory("home");
  h = pushPage(h, "albums", same);
  h = pushPage(h, "album:X", same);
  assert.equal(currentOf(h), "album:X");
  h = goBack(h);
  assert.equal(currentOf(h), "albums");
  assert.equal(canGoForward(h), true);
  h = goBack(h);
  assert.equal(currentOf(h), "home");
  assert.equal(canGoBack(h), false);
  h = goForward(goForward(h));
  assert.equal(currentOf(h), "album:X");
});

test("履歴：戻れない・進めないときは、何も起きない", () => {
  const h = newHistory("home");
  assert.equal(goBack(h), h);
  assert.equal(goForward(h), h);
});

test("履歴：今と同じページへ移っても、履歴は増えない", () => {
  const h = newHistory("home");
  assert.equal(pushPage(h, "home", same), h);
});

test("履歴：途中に戻ってから別のページへ移ると、進む側は捨てる", () => {
  let h = newHistory("home");
  h = pushPage(pushPage(h, "albums", same), "artists", same);
  h = goBack(h); // albums
  h = pushPage(h, "genres", same);
  assert.deepEqual(h.stack, ["home", "albums", "genres"]);
  assert.equal(canGoForward(h), false);
});

test("履歴：置き換えは、今のページだけを変えて、履歴を増やさない", () => {
  let h = pushPage(newHistory("home"), "pl:1", same);
  h = replacePage(h, "songs");
  assert.deepEqual(h.stack, ["home", "songs"]);
  assert.equal(h.index, 1);
});

test("履歴：覚える数を超えたら、古いものから捨てる", () => {
  let h = newHistory("p0");
  for (let i = 1; i <= HISTORY_MAX + 20; i++) h = pushPage(h, `p${i}`, same);
  assert.equal(h.stack.length, HISTORY_MAX);
  assert.equal(currentOf(h), `p${HISTORY_MAX + 20}`);
  assert.equal(h.index, HISTORY_MAX - 1);
});

test("キー：Mac は ⌘[ と ⌘]、Windows は Alt＋← と Alt＋→", () => {
  assert.equal(key({ key: "[", metaKey: true }), "back");
  assert.equal(key({ key: "]", metaKey: true }), "forward");
  assert.equal(key({ key: "ArrowLeft", altKey: true }), "back");
  assert.equal(key({ key: "ArrowRight", altKey: true }), "forward");
});

test("キー：⌘←（前の曲）や単なる [ ・ ← は、戻る・進むにしない", () => {
  assert.equal(key({ key: "ArrowLeft", metaKey: true }), null); // 前の曲に使っている
  assert.equal(key({ key: "[" }), null);
  assert.equal(key({ key: "ArrowLeft" }), null); // 5 秒戻る
  assert.equal(key({ key: "[", metaKey: true, shiftKey: true }), null);
});

test("履歴：消したページは、戻る・進むの先から外れる", () => {
  let h = newHistory("home");
  h = pushPage(h, "pl:A", same);
  h = pushPage(h, "playlists", same);
  h = pushPage(h, "pl:B", same);
  h = goBack(h); // いまは playlists。戻る先に pl:A、進む先に pl:B
  h = removePages(h, (p) => p === "pl:A" || p === "pl:B", same);
  assert.deepEqual(h.stack, ["home", "playlists"]);
  assert.equal(currentOf(h), "playlists");
  assert.equal(canGoForward(h), false);
  assert.equal(currentOf(goBack(h)), "home");
});

test("履歴：今のページが消えたら、その手前のページが今になる", () => {
  let h = newHistory("home");
  h = pushPage(h, "albums", same);
  h = pushPage(h, "pl:A", same);
  h = removePages(h, (p) => p === "pl:A", same);
  assert.equal(currentOf(h), "albums");
  assert.equal(canGoForward(h), false);
});

test("履歴：取り除いたあとに同じページが続いたら 1 つにまとめる", () => {
  let h = newHistory("home");
  h = pushPage(h, "playlists", same);
  h = pushPage(h, "pl:A", same);
  h = pushPage(h, "playlists", same);
  h = removePages(h, (p) => p === "pl:A", same);
  assert.deepEqual(h.stack, ["home", "playlists"]);
  assert.equal(currentOf(h), "playlists");
});

test("履歴：消すものが無ければ、そのまま", () => {
  const h = pushPage(newHistory("home"), "albums", same);
  assert.equal(removePages(h, () => false, same), h);
});
