// 着せ替えの選び方と、文字の雨の文字の選び方を確かめる
import { test } from "node:test";
import assert from "node:assert/strict";
import { glyphOf, motifOf } from "./dopagakiBackdrop";
import { createDrifters, drifterPace } from "./dopagakiDrifters";

test("スキンの名前から着せ替えを選ぶ。標準や知らない名前は宇宙", () => {
  assert.equal(motifOf("ocean"), "ocean");
  assert.equal(motifOf("forest"), "forest");
  assert.equal(motifOf("latte"), "latte");
  assert.equal(motifOf("terminal"), "terminal");
  assert.equal(motifOf("standard"), "galaxy");
  assert.equal(motifOf(undefined), "galaxy");
  assert.equal(motifOf("unknown"), "galaxy");
});

test("文字の雨の文字は、同じ番号なら同じで、負の数や小数でも 1 文字を返す", () => {
  assert.equal(glyphOf(3), glyphOf(3));
  for (const n of [0, 1, 7.9, -1, -123, 1e6]) assert.equal([...glyphOf(n)].length, 1);
  assert.notEqual(glyphOf(0), glyphOf(1));
});

test("ドリフターは時間で現れて消え、テーマを変えると前のものは残らない", () => {
  const at = createDrifters(() => 0);
  assert.deepEqual(at("ocean", 0), []);
  assert.deepEqual(at("ocean", 649), []);
  const [fish] = at("ocean", 650);
  assert.equal(fish.kind, "fish");
  assert.equal(at("ocean", 3000)[0], fish);
  assert.equal(at("ocean", 9000).includes(fish), false);
  assert.deepEqual(at("forest", 9100), []);
  assert.equal(at("forest", 9750)[0].kind, "bird");
  assert.deepEqual(at("terminal", 12000), []);
});

test("出現が最も遅い場合でも鳥とロケットが先に現れ、落ち葉と流れ星も出る", () => {
  for (const [theme, first, second] of [["forest", "bird", "leaf"], ["nebula", "rocket", "meteor"]]) {
    const at = createDrifters(() => 0.999);
    assert.deepEqual(at(theme, 0), []);
    assert.equal(at(theme, 1300)[0].kind, first);
    assert.equal(at(theme, 9000).at(-1)?.kind, second);
  }
});

test("標準スキンでは、四分音符・八分音符・二連の八分音符・ト音記号が順に昇ってくる", () => {
  const at = createDrifters(() => 0);
  const kinds = new Set<string>();
  for (let time = 0; time < 60000; time += 100) for (const drifter of at("standard", time, 100)) kinds.add(drifter.kind);
  assert.deepEqual([...kinds].sort(), ["beamed", "clef", "eighth", "quarter"]);
  const first = createDrifters(() => 0);
  first("standard", 0);
  assert.equal(first("standard", 650)[0].kind, "quarter");
});

test("ゲージが強いほど、同時に出る数が増え、出る間隔が短くなる", () => {
  let before = drifterPace(35);
  for (const value of [50, 65, 80, 100, 101]) {
    const now = drifterPace(value);
    assert.ok(now.max >= before.max && now.gap < before.gap, `${value}`);
    before = now;
  }
  assert.equal(drifterPace(35).max, 1);
  assert.equal(drifterPace(100).max, 4);
  const count = (intensity: number) => {
    const at = createDrifters(() => 0.5);
    const starts = new Set<number>();
    for (let time = 0; time < 60000; time += 100) for (const d of at("standard", time, intensity)) starts.add(d.start);
    return starts.size;
  };
  assert.ok(count(100) > count(65) && count(65) > count(35));
  // 限界突破でも、同時に出る数の上限を超えない
  const at = createDrifters(() => 0.5);
  for (let time = 0; time < 60000; time += 100) assert.ok(at("standard", time, 101).length <= 6);
});
