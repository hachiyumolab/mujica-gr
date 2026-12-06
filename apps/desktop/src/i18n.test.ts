// 多言語化の仕組みと、訳の表を確かめる
import { test } from "node:test";
import assert from "node:assert/strict";
import { format, LANGUAGES, resolveLocale } from "./i18n/index.ts";
import { MESSAGES } from "./i18n/messages/index.ts";
import type { Message, MessageKey } from "./i18n/messages/index.ts";

test("システムの言語：近い言語を選び、中国語は地域で簡体字と繁体字を分ける。どれにも合わなければ英語", () => {
  assert.equal(resolveLocale(["ja-JP"]), "ja");
  assert.equal(resolveLocale(["en-GB"]), "en");
  assert.equal(resolveLocale(["zh-CN"]), "zh-Hans");
  assert.equal(resolveLocale(["zh"]), "zh-Hans");
  assert.equal(resolveLocale(["zh-TW"]), "zh-Hant");
  assert.equal(resolveLocale(["zh-HK"]), "zh-Hant");
  assert.equal(resolveLocale(["zh-Hant-TW"]), "zh-Hant");
  assert.equal(resolveLocale(["pt-PT"]), "pt-BR");
  assert.equal(resolveLocale(["ko-KR"]), "ko");
  assert.equal(resolveLocale(["in-ID"]), "id");
  // 先頭が選べない言語なら、次の希望を見る
  assert.equal(resolveLocale(["nl-NL", "de-DE"]), "de");
  assert.equal(resolveLocale(["nl-NL"]), "en");
  assert.equal(resolveLocale([]), "en");
});

test("文の組み立て：差し込み・数の書き方・数で変わる言い方", () => {
  assert.equal(format("「{name}」を作りました", "ja", { name: "朝" }), "「朝」を作りました");
  assert.equal(format("{count} 曲", "de", { count: 1234 }), "1.234 曲"); // 数はその言語の書き方
  const songs = { one: "{count} song", other: "{count} songs" };
  assert.equal(format(songs, "en", { count: 1 }), "1 song");
  assert.equal(format(songs, "en", { count: 2 }), "2 songs");
  const ru = { one: "{count} трек", few: "{count} трека", many: "{count} треков", other: "{count} трека" };
  assert.equal(format(ru, "ru", { count: 1 }), "1 трек");
  assert.equal(format(ru, "ru", { count: 3 }), "3 трека");
  assert.equal(format(ru, "ru", { count: 5 }), "5 треков");
  assert.equal(format(ru, "ru", { count: 21 }), "21 трек");
  // 足りない区分は other を使う。値の無い差し込みは、そのまま残す
  assert.equal(format({ other: "{count} items" }, "en", { count: 1 }), "1 items");
  assert.equal(format("{missing}", "en", {}), "{missing}");
});

// 文に含まれる差し込み口の名前（数で変わる文は、すべての区分をまとめて）
const slots = (message: Message) => {
  const texts = typeof message === "string" ? [message] : Object.values(message);
  return [...new Set(texts.flatMap((text) => [...(text ?? "").matchAll(/\{(\w+)\}/g)].map((m) => m[1])))].sort();
};

test("訳の表：すべての言語で、差し込み口（{name} など）が日本語と同じ", () => {
  const keys = Object.keys(MESSAGES.ja) as MessageKey[];
  for (const { code } of LANGUAGES) {
    for (const key of keys) {
      assert.deepEqual(slots(MESSAGES[code][key]), slots(MESSAGES.ja[key]), `${code} の ${key}`);
    }
  }
});

test("訳の表：日本語以外に、ひらがな・カタカナが残っていない（訳し忘れ）", () => {
  const kana = /[぀-ヿ]/;
  for (const { code } of LANGUAGES) {
    if (code === "ja") continue;
    for (const [key, message] of Object.entries(MESSAGES[code])) {
      for (const text of typeof message === "string" ? [message] : Object.values(message)) {
        assert.ok(!kana.test(text ?? ""), `${code} の ${key}: ${text}`);
      }
    }
  }
});

test("訳の表：数で言い方が変わる文には other がある", () => {
  for (const { code } of LANGUAGES) {
    for (const [key, message] of Object.entries(MESSAGES[code])) {
      if (typeof message !== "string") assert.ok(message.other, `${code} の ${key}`);
    }
  }
});

test("言語をまたぐ判定：ボタンの名前から光り方を決める処理は、どの言語の名前でも同じ答えになる", async () => {
  const { pressKindOf } = await import("./dopagakiSpace.ts");
  const { MESSAGES } = await import("./i18n/messages/index.ts");
  const text = (value: Message, locale: (typeof LANGUAGES)[number]["code"]) => format(value, locale, { name: "x" });
  for (const { code } of LANGUAGES) {
    const m = MESSAGES[code];
    assert.equal(pressKindOf(text(m["player.shuffle"], code)), "shuffle", code);
    assert.equal(pressKindOf(text(m["player.repeat"], code)), "repeat", code);
    assert.equal(pressKindOf(text(m["player.next"], code)), "next", code);
    assert.equal(pressKindOf(text(m["player.prev"], code)), "prev", code);
    assert.equal(pressKindOf(text(m["player.pause"], code)), "pause", code);
    assert.equal(pressKindOf(text(m["player.play"], code)), "play", code);
    assert.equal(pressKindOf(text(m["lib.playNamed"], code)), "play", code);
    assert.equal(pressKindOf(text(m["common.delete"], code)), "remove", code);
  }
});

test("タグが無いときの目印は、言語を変えたあとでも見分けられる", async () => {
  const { isUnsetLabel } = await import("./screens/libraryData.ts");
  for (const { code } of LANGUAGES) {
    assert.ok(isUnsetLabel(format(MESSAGES[code]["unset.artist"], code)), code);
    assert.ok(isUnsetLabel(format(MESSAGES[code]["unset.album"], code)), code);
  }
  assert.equal(isUnsetLabel("青い波"), false);
});

test("裏側から届く、よく出る日本語のエラー文は、今の言語に直す。知らない文はそのまま", async () => {
  const { describeError } = await import("./qiDrive/errors.ts");
  const { setLanguagePreference } = await import("./i18n/index.ts");
  try {
    setLanguagePreference("en");
    assert.equal(describeError("Mujica API に接続できません: connection refused"), "Can't reach the Mujica API: connection refused");
    assert.equal(describeError("ダウンロードを中止しました"), "Download cancelled");
    assert.equal(describeError("知らない文"), "知らない文");
    setLanguagePreference("ja");
    assert.equal(describeError("Mujica API に接続できません: x"), "Mujica API に接続できません: x");
  } finally {
    setLanguagePreference("ja");
  }
});

test("日付・並べ替えは、今の言語で行う", async () => {
  const { dateFormat, compareText, setLanguagePreference } = await import("./i18n/index.ts");
  try {
    setLanguagePreference("en");
    assert.match(dateFormat({ year: "numeric", month: "long", day: "numeric" }).format(new Date(2026, 11, 7)), /December/);
    assert.ok(compareText("track 2", "track 10") < 0); // 数字は数として比べる
    setLanguagePreference("ja");
    assert.match(dateFormat({ year: "numeric", month: "long", day: "numeric" }).format(new Date(2026, 11, 7)), /12月/);
  } finally {
    setLanguagePreference("ja");
  }
});
