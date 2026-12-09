import { test } from "node:test";
import assert from "node:assert/strict";
import { parentOf, runBackGuard, sameGamePage, setBackGuard } from "./gamePage";

test("同じページか：無いときはゲームのホーム。形式と難易度は、アーティストと形式まで比べる", () => {
  assert.equal(sameGamePage(undefined, { name: "home" }), true);
  assert.equal(sameGamePage({ name: "form", artist: null }, { name: "form", artist: "A" }), false);
  assert.equal(sameGamePage({ name: "setup", rule: "intro", artist: "A" }, { name: "setup", rule: "intro", artist: "A" }), true);
  assert.equal(sameGamePage({ name: "setup", rule: "intro", artist: null }, { name: "setup", rule: "guess", artist: null }), false);
});

test("1 つ上のページ：難易度 → 形式 → （検定ならアーティスト選び）→ ホーム", () => {
  assert.deepEqual(parentOf({ name: "setup", rule: "guess", artist: "A" }), { name: "form", artist: "A" });
  assert.deepEqual(parentOf({ name: "form", artist: "A" }), { name: "artists" });
  assert.deepEqual(parentOf({ name: "form", artist: null }), { name: "home" });
  assert.deepEqual(parentOf({ name: "artists" }), { name: "home" });
  assert.equal(parentOf({ name: "home" }), null);
});

test("戻るの横取り：登録した間だけ効く", () => {
  assert.equal(runBackGuard(), false);
  let asked = 0;
  setBackGuard(() => { asked += 1; return true; });
  assert.equal(runBackGuard(), true);
  setBackGuard(null);
  assert.equal(runBackGuard(), false);
  assert.equal(asked, 1);
});
