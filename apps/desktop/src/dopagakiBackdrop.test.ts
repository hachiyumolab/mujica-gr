// 着せ替えの選び方と、文字の雨の文字の選び方を確かめる
import { test } from "node:test";
import assert from "node:assert/strict";
import { glyphOf, motifOf } from "./dopagakiBackdrop";
import { createDrifters, drawDrifter, drifterPace, type Drifter } from "./dopagakiDrifters";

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

test("ネビュラでは、ロケットは流れ星の半分の頻度で、そのぶん UFO が出る", () => {
  const at = createDrifters(() => 0);
  const counts = new Map<string, number>();
  const seen = new Set<number>();
  for (let time = 0; time < 120000; time += 100) {
    for (const drifter of at("nebula", time, 100)) {
      if (seen.has(drifter.start)) continue;
      seen.add(drifter.start);
      counts.set(drifter.kind, (counts.get(drifter.kind) ?? 0) + 1);
    }
  }
  const rocket = counts.get("rocket") ?? 0, ufo = counts.get("ufo") ?? 0, meteor = counts.get("meteor") ?? 0;
  assert.ok(rocket > 5 && ufo > 5, JSON.stringify([...counts]));
  assert.ok(Math.abs(rocket - ufo) <= 1, `ロケットと UFO は同じ数：${rocket} / ${ufo}`);
  assert.ok(Math.abs(meteor - (rocket + ufo)) <= 2, `流れ星は、ロケットと UFO を合わせた数：${meteor}`);
});

// 描画の呼び出しを記録するだけの、偽の canvas
function recorder() {
  const calls: { name: string; args: number[] }[] = [];
  const gradient = { addColorStop() {} };
  const g = new Proxy({}, {
    get: (_target, name: string) => {
      if (name === "createLinearGradient") return () => gradient;
      return (...args: unknown[]) => { calls.push({ name, args: args.filter((a): a is number => typeof a === "number") }); };
    },
    set: () => true,
  }) as unknown as CanvasRenderingContext2D;
  return { g, calls };
}

test("ロケットは、まっすぐ飛ぶだけ：位置は一直線に並び、機首は常にその向きを向く", () => {
  const rocket: Drifter = { kind: "rocket", start: 0, duration: 4000, direction: 1, x: 0.5, y: 0.5, size: 30, tint: 0 };
  const width = 900, height = 600;
  const points: [number, number][] = [];
  const angles: number[] = [];
  for (let progress = 0.2; progress <= 0.8; progress += 0.1) {
    const { g, calls } = recorder();
    drawDrifter(g, rocket, rocket.duration * progress, width, height, ["#f00", "#0f0", "#00f"], "#fff", true);
    const move = calls.find((c) => c.name === "translate")!.args;
    points.push([move[0], move[1]]);
    angles.push(calls.find((c) => c.name === "rotate")!.args[0]);
  }
  // 向きは、ずっと同じ
  for (const angle of angles) assert.ok(Math.abs(angle - angles[0]) < 1e-9, `機首の向きが変わった：${angles}`);
  // 位置は、その向きの直線上（機首の向き＝進む向き）
  const [x0, y0] = points[0];
  for (const [x, y] of points.slice(1)) {
    const along = Math.atan2(y - y0, x - x0);
    assert.ok(Math.abs(along - angles[0]) < 1e-6, `進む向きと機首がずれている：${along} / ${angles[0]}`);
  }
  // 反対向きに飛ぶものも、まっすぐ（左右を入れ替えるだけ）
  const left = { ...rocket, direction: -1 };
  const { g, calls } = recorder();
  drawDrifter(g, left, 2000, width, height, ["#f00", "#0f0", "#00f"], "#fff", true);
  assert.ok(calls.some((c) => c.name === "scale" && c.args[0] < 0));
});

test("ラテでは、コーヒー豆・ビスケット・ハート・湯気が順に昇ってくる。", () => {
  const at = createDrifters(() => 0);
  const kinds = new Set<string>();
  for (let time = 0; time < 60000; time += 100) for (const drifter of at("latte", time, 100)) kinds.add(drifter.kind);
  assert.deepEqual([...kinds].sort(), ["bean", "biscuit", "heart", "steam"]);
  const first = createDrifters(() => 0);
  first("latte", 0);
  assert.equal(first("latte", 650)[0].kind, "bean");
});

test("どのドリフターも、線だけで描く（塗らない）", () => {
  const all = ["fish", "bird", "leaf", "rocket", "meteor", "ufo", "quarter", "eighth", "beamed", "clef", "bean", "biscuit", "heart", "steam", "jellyfish", "brace", "tilde", "prompt"] as const;
  for (const kind of all) {
    const drifter: Drifter = { kind, start: 0, duration: 4000, direction: 1, x: 0.5, y: 0.5, size: 30, tint: 1 };
    const { g, calls } = recorder();
    drawDrifter(g, drifter, 2000, 900, 600, ["#f00", "#0f0", "#00f"], "#fff", true);
    assert.ok(calls.some((c) => c.name === "stroke"), `${kind}：線を描く`);
    assert.ok(!calls.some((c) => c.name === "fill" || c.name === "fillRect"), `${kind}：塗らない`);
  }
});

test("オーシャンでは、魚とクラゲが交互に出る", () => {
  const at = createDrifters(() => 0);
  const kinds = new Set<string>();
  for (let time = 0; time < 60000; time += 100) for (const drifter of at("ocean", time, 100)) kinds.add(drifter.kind);
  assert.deepEqual([...kinds].sort(), ["fish", "jellyfish"]);
});

test("ターミナルでは、波括弧・チルダ・プロンプトが昇ってくる", () => {
  const at = createDrifters(() => 0);
  const kinds = new Set<string>();
  for (let time = 0; time < 60000; time += 100) for (const drifter of at("terminal", time, 100)) kinds.add(drifter.kind);
  assert.deepEqual([...kinds].sort(), ["brace", "prompt", "tilde"]);
});
