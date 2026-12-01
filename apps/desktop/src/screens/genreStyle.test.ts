import assert from "node:assert/strict";
import test from "node:test";
import { genreHue } from "./genreStyle";

test("ジャンルの色：決めてあるジャンルは、いつも同じ色", () => {
  assert.equal(genreHue("JPop"), genreHue("JPop"));
  assert.equal(typeof genreHue("Rock"), "number");
});

test("ジャンルの色：大文字小文字・全角半角・記号・空白の違いは同じジャンルとして扱う", () => {
  assert.equal(genreHue("Alt. Rock"), genreHue("alt rock"));
  assert.equal(genreHue("ＪＰＯＰ"), genreHue("jpop"));
  assert.equal(genreHue("Hip-Hop"), genreHue("HIPHOP"));
});

test("ジャンルの色：Pop と Pops（表記の違い）は同じ色", () => {
  assert.equal(genreHue("Pop"), genreHue("Pops"));
});

test("ジャンルの色：知らないジャンルも、名前から決まった色になり、0〜359 に収まる", () => {
  const hue = genreHue("Shoegaze") as number;
  assert.equal(hue, genreHue("Shoegaze"));
  assert.ok(hue >= 0 && hue < 360);
  assert.notEqual(genreHue("Shoegaze"), genreHue("Folk"));
});

test("ジャンルの色：ジャンルが無い（空・記号だけ）ときは色を付けない", () => {
  assert.equal(genreHue(""), null);
  assert.equal(genreHue("  "), null);
  assert.equal(genreHue("---"), null);
});

test("ジャンルの色：数の多い主なジャンルは、色相が 20 度以上離れている", () => {
  const main = ["JPop", "Anime", "Soundtrack", "Pop", "Rock", "Electronic", "VOCALOID"].map((g) => genreHue(g) as number);
  for (let i = 0; i < main.length; i++) {
    for (let j = i + 1; j < main.length; j++) {
      const d = Math.abs(main[i] - main[j]);
      assert.ok(Math.min(d, 360 - d) >= 20, `${i} と ${j} が近すぎる`);
    }
  }
});
