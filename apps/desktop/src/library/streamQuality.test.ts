import assert from "node:assert/strict";
import test from "node:test";
import { audioUrl } from "../screens/libraryData.ts";
import { isSavingStream } from "./streamQuality.ts";

test("小さくした音声の URL だけを、節約の再生として見分ける", () => {
  const original = audioUrl("http://h:1/", "a b", "original");
  assert.equal(original, "http://h:1/api/v1/library/tracks/a%20b/audio");
  assert.equal(isSavingStream(original), false);
  for (const quality of ["standard", "saver"] as const) {
    const url = audioUrl("http://h:1", "a", quality);
    assert.equal(url, `http://h:1/api/v1/library/tracks/a/audio?quality=${quality}`);
    assert.equal(isSavingStream(url), true);
  }
  assert.equal(isSavingStream("asset://localhost/song.mp3"), false);
});
