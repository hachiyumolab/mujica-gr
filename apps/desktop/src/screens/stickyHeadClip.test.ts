import assert from "node:assert/strict";
import test from "node:test";
import { stickyHeadClip } from "./stickyHeadClip";

test("見出しの切り取り：見出しが行にかかっていなければ、切り取らない", () => {
  assert.equal(stickyHeadClip(100, 100), "");
  assert.equal(stickyHeadClip(80, 100), "");
});

test("見出しの切り取り：見出しの下端より上に来た行の分だけ、上から切る（左右と下は少し広げる）", () => {
  assert.equal(stickyHeadClip(84, 22), "inset(62px -8px -8px -8px)");
  assert.equal(stickyHeadClip(84.4, 22), "inset(62px -8px -8px -8px)");
});

test("見出しの切り取り：位置が測れないとき（NaN）は、切り取らない", () => {
  assert.equal(stickyHeadClip(Number.NaN, 0), "");
});
