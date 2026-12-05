import assert from "node:assert/strict";
import test from "node:test";
import { automixKindOf, pressKindOf, normalizeIntensity, intensityFromShown, shownIntensity, rubberBand, LIMIT_BREAK_INTENSITY, clampIntensity, dropEnvelope, laserAngles, dopaLevels, panelOpacity, projectPoint, sphereDrift, springStep, stretchOf, viewAngles } from "./dopagakiSpace";

test("強さは 35〜100 の 5 刻みにそろえる（以前の低い値は 35 になる）", () => {
  assert.equal(clampIntensity(10), 35);
  assert.equal(clampIntensity(130), 100);
  // 中の強さは、画面の目盛り（10〜100% の 5 刻み）にそろう
  assert.equal(shownIntensity(35), 10);
  assert.equal(shownIntensity(100), 100);
  assert.equal(shownIntensity(65), 50);
  assert.equal(intensityFromShown(10), 35);
  assert.equal(intensityFromShown(100), 100);
  for (let shown = 10; shown <= 100; shown += 5) assert.equal(shownIntensity(intensityFromShown(shown)), shown);
});

test("パネルの濃さは、弱いと 50%、最大で 35%", () => {
  assert.equal(panelOpacity(35), 50);
  assert.equal(panelOpacity(100), 35);
  assert.ok(panelOpacity(65) < 50 && panelOpacity(65) > 35);
  assert.equal(panelOpacity(0), 50);
});

test("マウスが中央なら正面、端に寄せるほど向きが変わり、窓の外は端で止まる", () => {
  assert.deepEqual(viewAngles(500, 300, 1000, 600), { yaw: 0, pitch: 0 });
  const edge = viewAngles(1000, 0, 1000, 600);
  assert.ok(edge.yaw > 0 && edge.pitch < 0);
  assert.deepEqual(viewAngles(5000, -300, 1000, 600), edge);
  assert.deepEqual(viewAngles(10, 10, 0, 0), { yaw: 0, pitch: 0 });
});

test("手前の点は、向きを変えると横へ動く", () => {
  const front = projectPoint(Math.PI / 2, Math.PI / 2, 100, { yaw: 0, pitch: 0 });
  assert.ok(Math.abs(front.x) < 1e-6 && front.depth > 0.99);
  assert.ok(projectPoint(Math.PI / 2, Math.PI / 2, 100, { yaw: 0.5, pitch: 0 }).x > 20);
});

test("スライダー 1 本で、すべての強さが弱から強へ少しずつ変わる", () => {
  let before = dopaLevels(35);
  assert.ok(before.shards > 0 && before.wave > 0); // 弱くても、少しは出る
  for (let value = 40; value <= 100; value += 5) {
    const now = dopaLevels(value);
    for (const key of ["nebula", "sphere", "shards", "wave", "tilt", "drift", "glitterLife", "glitterSize", "glitterRate", "glitterSpread", "burstCount", "burstSpeed", "burstLife", "laser", "flare", "veil", "blackout"] as const) assert.ok(now[key] > before[key], key);
    assert.ok(now.panel <= before.panel);
    before = now;
  }
});

test("球体はマウスの方へ寄り、時間で漂う。再生画面では控えめ", () => {
  assert.deepEqual(sphereDrift({ yaw: 0, pitch: 0 }, 0, 1, false), { x: 0, y: 0 });
  const right = sphereDrift({ yaw: 0.9, pitch: -0.65 }, 0, 1, false);
  assert.ok(right.x > 0.5 && right.y < -0.3);
  const behind = sphereDrift({ yaw: 0.9, pitch: -0.65 }, 0, 1, true);
  assert.ok(behind.x < right.x && behind.x > 0);
  assert.notEqual(sphereDrift({ yaw: 0, pitch: 0 }, 4000, 1, false).x, 0);
});

test("ばねは、行きすぎてから目標に落ち着く", () => {
  const spring = { value: 0, speed: 0 };
  let highest = 0;
  for (let i = 0; i < 120; i += 1) {
    springStep(spring, 100, 32);
    highest = Math.max(highest, spring.value);
  }
  assert.ok(highest > 105 && highest < 150);
  assert.ok(Math.abs(spring.value - 100) < 0.5);
});

test("コマが大きく飛んでも、ばねは暴れない。伸びには上限がある", () => {
  const spring = { value: 0, speed: 0 };
  for (let i = 0; i < 50; i += 1) springStep(spring, 100, 5000);
  assert.ok(Math.abs(spring.value - 100) < 1);
  assert.equal(stretchOf(0), 0);
  assert.equal(stretchOf(100), 0.18);
});

test("盛り上がりの入りの光は、一瞬で立ち上がってゆっくり消える。レーザーの本数もスライダーで増える", () => {
  assert.equal(dropEnvelope(0), 0);
  assert.ok(dropEnvelope(0.04) > 0.99);
  assert.ok(dropEnvelope(0.5) < dropEnvelope(0.2));
  assert.equal(dropEnvelope(1), 0);
  assert.ok(dopaLevels(100).laserBeams > dopaLevels(35).laserBeams);
});

test("レーザーは扇が開き、左右の発射口は鏡写しに動く", () => {
  const width = (angles: number[]) => angles[angles.length - 1] - angles[0];
  assert.ok(width(laserAngles(0.3, 0, 5)) > width(laserAngles(0, 0, 5)) * 3);
  const left = laserAngles(0.37, -1, 4);
  const right = laserAngles(0.37, 1, 4);
  left.forEach((angle, k) => assert.ok(Math.abs(angle + right[right.length - 1 - k]) < 1e-9));
});

test("ホワイトアウトは、いちばん強くても 6 割まで", () => {
  assert.ok(dopaLevels(100).veil <= 0.6);
});

test("100 で派手な演出が加わり、限界突破（101）はその上をいく。ホワイトアウトは 100 で 6 割・限界突破で 8 割まで", () => {
  const before = dopaLevels(95);
  const top = dopaLevels(100);
  const beyond = dopaLevels(LIMIT_BREAK_INTENSITY);
  assert.equal(before.limit, false);
  assert.equal(top.limit, true);
  assert.equal(top.hyper, false);
  assert.equal(beyond.hyper, true);
  for (const key of ["burstCount", "glitterRate", "laserBeams", "burstSpeed", "veil", "shards", "shake", "punch", "chroma", "echoes", "ribbons", "warpMs", "glitchMs"] as const) assert.ok(beyond[key] > top[key], key);
  assert.ok(beyond.miniEvery < top.miniEvery && beyond.panel < top.panel);
  assert.ok(top.veil <= 0.6 && beyond.veil <= 0.8);
  assert.equal(normalizeIntensity(101), 101);
  assert.equal(normalizeIntensity(130), 100);
  assert.equal(normalizeIntensity(10), 35);
});

test("押し込むと、ゴムのように伸びにくくなる", () => {
  assert.equal(rubberBand(0), 0);
  assert.ok(rubberBand(30) > rubberBand(10));
  assert.ok(rubberBand(60) - rubberBand(30) < rubberBand(30) - rubberBand(0));
  assert.ok(rubberBand(1000) < 30);
});

test("ボタンの名前から、光り方を決める", () => {
  assert.equal(pressKindOf("再生"), "play");
  assert.equal(pressKindOf("一時停止"), "pause");
  assert.equal(pressKindOf("次の曲"), "next");
  assert.equal(pressKindOf("前の曲"), "prev");
  assert.equal(pressKindOf("シャッフル"), "shuffle");
  assert.equal(pressKindOf("シャッフルして再生"), "shuffle");
  assert.equal(pressKindOf("リピート"), "repeat");
  assert.equal(pressKindOf("削除"), "remove");
  assert.equal(pressKindOf("プレイリストから外す"), "remove");
  assert.equal(pressKindOf("再生キュー"), "default");
  assert.equal(pressKindOf("設定"), "default");
  assert.equal(pressKindOf("next"), "next");
});

test("オートミックスの切り替えで、オンにしたかオフにしたかを決める", () => {
  // キューのボタン：押した瞬間は、まだ前の状態
  assert.equal(automixKindOf({ pressed: "false", checked: null }), "automix-on");
  assert.equal(automixKindOf({ pressed: "true", checked: null }), "automix-off");
  // 設定のスイッチ：押した瞬間に、もう切り替わっている
  assert.equal(automixKindOf({ pressed: null, checked: true }), "automix-on");
  assert.equal(automixKindOf({ pressed: null, checked: false }), "automix-off");
});
