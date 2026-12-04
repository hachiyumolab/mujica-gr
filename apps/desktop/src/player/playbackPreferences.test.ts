// 曲のつなぎ方（オフ／AutoMix／Dpgk-Remix）と、保存した設定の読み方を確かめる
import assert from "node:assert/strict";
import test from "node:test";
import { mixModeOf, withMixMode } from "./playbackPreferences";

test("つなぐか（transition）と、拍を読むか（remix）から、つなぎ方を決める", () => {
  assert.equal(mixModeOf({ transition: false, remix: false, normalize: false }), "off");
  assert.equal(mixModeOf({ transition: false, remix: true, normalize: false }), "off");
  assert.equal(mixModeOf({ transition: true, remix: false, normalize: false }), "automix");
  assert.equal(mixModeOf({ transition: true, remix: true, normalize: true }), "remix");
});

test("つなぎ方を変えても、音量ノーマライズはそのまま", () => {
  const base = { transition: false, remix: false, normalize: true };
  assert.deepEqual(withMixMode(base, "remix"), { transition: true, remix: true, normalize: true });
  assert.deepEqual(withMixMode(base, "automix"), { transition: true, remix: false, normalize: true });
  assert.deepEqual(withMixMode({ transition: true, remix: true, normalize: true }, "off"), { transition: false, remix: false, normalize: true });
});
