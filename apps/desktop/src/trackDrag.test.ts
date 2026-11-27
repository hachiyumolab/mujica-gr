import assert from "node:assert/strict";
import test from "node:test";
import { readTrackDrag, TRACKS_LABEL_MIME, TRACKS_MIME } from "./library/LibraryContext";

function dragData(ids: string, label = "") {
  return {
    getData(type: string) {
      if (type === TRACKS_MIME) return ids;
      if (type === TRACKS_LABEL_MIME) return label;
      return "";
    },
  };
}

test("ドロップした曲のIDと名前を読み、曲順を保つ", () => {
  assert.deepEqual(readTrackDrag(dragData('["b",null,"","a",12]', "アルバム")), {
    ids: ["b", "a"],
    label: "アルバム",
  });
});

test("ドロップに有効な曲IDがなければ無視する", () => {
  for (const ids of ["", "{", "null", "[]", '[null,12,""]']) {
    assert.equal(readTrackDrag(dragData(ids)), null);
  }
});
