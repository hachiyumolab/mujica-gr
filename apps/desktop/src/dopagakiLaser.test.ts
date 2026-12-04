import assert from "node:assert/strict";
import test from "node:test";
import { beamsAt, facing, HIT_AGE, LASER_PATTERNS, project, rotate, scanBeam, segment, veilEnvelope } from "./dopagakiLaser";

const front = { yaw: 0, pitch: 0 };

test("手前の点ほど大きく写り、目より手前は写さない", () => {
  assert.deepEqual(project({ x: 0, y: 0, z: 0 }), { x: 0, y: 0, scale: 1 });
  assert.ok(project({ x: 1, y: 0, z: 3 })!.x > 1);
  assert.ok(project({ x: 1, y: 0, z: -3 })!.x < 1);
  assert.equal(project({ x: 0, y: 0, z: 10 }), null);
});

test("どのパターンも光を出し、入った直後はばらばら、そのあとはパターンだけ", () => {
  for (const pattern of LASER_PATTERNS) {
    const later = beamsAt(pattern, 0.5, 4, front, 1);
    assert.ok(later.length >= 6);
    for (const beam of later) assert.ok(Math.abs(Math.hypot(beam.dir.x, beam.dir.y, beam.dir.z) - 1) < 1e-9);
    assert.ok(later.every((beam) => beam.weight === 1));
  }
  const first = beamsAt("fan", 0.02, 4, front, 1);
  const again = beamsAt("fan", 0.02, 4, front, 1);
  assert.deepEqual(first, again); // 同じ時刻・同じ種なら同じ（描き直しても飛ばない）
  assert.notDeepEqual(beamsAt("fan", 0.02, 4, front, 2), first); // 入りごとに変わる
});

test("1 本が、HIT_AGE にまっすぐ目に当たる（マウスで向きを変えても）", () => {
  for (const angles of [front, { yaw: 0.6, pitch: -0.3 }]) {
    const hit = scanBeam(HIT_AGE, angles)!;
    assert.ok(facing(hit) > 0.999);
    assert.ok(facing(scanBeam(HIT_AGE + 0.05, angles)!) < 0.95);
  }
  assert.equal(scanBeam(0.5, front), null);
});

test("こちらへ向かう光は、目の直前で切って描く", () => {
  const line = segment({ origin: { x: 0, y: 2, z: 0 }, dir: { x: 0, y: 0, z: 1 }, color: 0, weight: 1 })!;
  assert.ok(line.toward && line.to.scale > 3);
  assert.equal(segment({ origin: { x: 0, y: 0, z: 5.5 }, dir: { x: 0, y: 0, z: 1 }, color: 0, weight: 1 }), null);
});

test("ホワイトアウトはすぐ立ち上がって引き、1.5 秒で消える", () => {
  assert.equal(veilEnvelope(0), 0);
  assert.equal(veilEnvelope(90), 1);
  assert.ok(veilEnvelope(500) < 0.4);
  assert.equal(veilEnvelope(1500), 0);
  assert.deepEqual(rotate({ x: 1, y: 2, z: 3 }, front), { x: 1, y: 2, z: 3 });
});
