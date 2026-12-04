import assert from "node:assert/strict";
import test from "node:test";
import { clampIntensity, panelOpacity, projectPoint, viewAngles } from "./dopagakiSpace";

test("強さは 35〜100 の 5 刻みにそろえる（以前の低い値は 35 になる）", () => {
  assert.equal(clampIntensity(10), 35);
  assert.equal(clampIntensity(67), 65);
  assert.equal(clampIntensity(130), 100);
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
