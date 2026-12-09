import assert from "node:assert/strict";
import test from "node:test";
import { preloadImage } from "./artworkPreload.ts";

test("次の曲のジャケットは、同じ URL を何度頼んでも 1 回だけ読む", () => {
  const original = globalThis.Image;
  const requested: string[] = [];
  globalThis.Image = class {
    decoding = "auto";
    set src(url: string) {
      requested.push(url);
    }
  } as unknown as typeof Image;
  try {
    preloadImage("http://h:1/api/v1/library/tracks/a/cover?size=960");
    preloadImage("http://h:1/api/v1/library/tracks/a/cover?size=960");
    preloadImage("http://h:1/api/v1/library/tracks/a/cover?size=160");
    preloadImage(null);
    preloadImage("");
    assert.deepEqual(requested, [
      "http://h:1/api/v1/library/tracks/a/cover?size=960",
      "http://h:1/api/v1/library/tracks/a/cover?size=160",
    ]);
  } finally {
    globalThis.Image = original;
  }
});
