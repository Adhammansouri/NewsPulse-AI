import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyEditorInput, cleanPastedArticle, countWords } from "./editorInput.js";

const arabicArticle = [
  "أعلنت وزارة الصحة اليوم عن إطلاق حملة وطنية للتطعيم ضد الحصبة تستهدف مليوني طفل في مختلف المحافظات.",
  "وقال المتحدث باسم الوزارة إن الحملة ستستمر أسبوعين كاملين وستشمل المدارس والمراكز الصحية والوحدات المتنقلة.",
  "وأضاف أن الوزارة وفرت كميات كافية من اللقاحات وجهزت أكثر من خمسة آلاف فريق ميداني لضمان وصول الخدمة إلى المناطق النائية.",
].join(" ");

const englishArticle =
  "The health ministry announced on Tuesday a nationwide measles vaccination campaign targeting two million children across all provinces. " +
  "A ministry spokesperson said the drive will run for two weeks and cover schools, clinics and mobile units. " +
  "He added that the ministry has secured enough doses and deployed more than five thousand field teams to reach remote areas.";

test("countWords counts Arabic and Latin words, ignoring bare punctuation", () => {
  assert.equal(countWords("اكتب منشور عن قمة المناخ"), 5);
  assert.equal(countWords("Gaza ceasefire talks"), 3);
  assert.equal(countWords("  hello   -  world ! "), 2);
  assert.equal(countWords(""), 0);
});

test("a long Arabic article is classified as article", () => {
  assert.equal(classifyEditorInput(arabicArticle).kind, "article");
});

test("60+ words is an article even as one unbroken line without sentence marks", () => {
  const flat = "كلمة ".repeat(60).trim();
  assert.equal(countWords(flat), 60);
  assert.equal(classifyEditorInput(flat).kind, "article");
  assert.equal(classifyEditorInput("كلمة ".repeat(59).trim()).kind, "topic");
});

test("a long English article is classified as article", () => {
  assert.equal(classifyEditorInput(englishArticle).kind, "article");
});

test("a medium text with two sentences is an article, a one-sentence one is not", () => {
  const twoSentences =
    "قررت الحكومة رفع الحد الأدنى للأجور بنسبة عشرة في المئة اعتباراً من الشهر المقبل في جميع القطاعات. " +
    "وأكد رئيس الوزراء أن القرار يأتي استجابة لارتفاع الأسعار وسيشمل موظفي الدولة والعاملين في القطاع الخاص على حد سواء.";
  assert.ok(countWords(twoSentences) >= 35 && countWords(twoSentences) < 60);
  assert.equal(classifyEditorInput(twoSentences).kind, "article");

  const oneSentence =
    "اكتب لي منشوراً طويلاً عن قرار الحكومة برفع الحد الأدنى للأجور بنسبة عشرة في المئة اعتباراً من الشهر المقبل في جميع القطاعات وأثره على الأسعار والمواطنين";
  assert.ok(countWords(oneSentence) >= 25);
  assert.equal(classifyEditorInput(oneSentence).kind, "topic");
});

test("a medium text spread over two lines is an article", () => {
  const text =
    "Parliament approved the new budget late on Monday after a heated debate that lasted nearly nine hours\n" +
    "The opposition walked out before the vote and promised to challenge the decision before the constitutional court next week";
  assert.ok(countWords(text) >= 35 && countWords(text) < 60);
  assert.equal(classifyEditorInput(text).kind, "article");
});

test("short Arabic and English topics stay topics", () => {
  for (const topic of [
    "اكتب منشور عن قمة المناخ في البرازيل",
    "Gaza ceasefire talks",
    "أسعار الذهب اليوم",
    "قمة المناخ.\nالبرازيل.",
  ]) {
    const result = classifyEditorInput(topic);
    assert.equal(result.kind, "topic", topic);
    assert.equal(result.kind === "topic" && result.text, topic);
  }
});

test("empty input is a topic", () => {
  assert.deepEqual(classifyEditorInput("   "), { kind: "topic", text: "" });
});

test("a single URL is a url, trimmed", () => {
  assert.deepEqual(classifyEditorInput("  https://example.com/news/story-1?x=1  \n"), {
    kind: "url",
    url: "https://example.com/news/story-1?x=1",
  });
  assert.equal(classifyEditorInput("http://example.com").kind, "url");
});

test("a URL followed by text is not a url", () => {
  assert.equal(classifyEditorInput("https://example.com/story لخص هذا الخبر").kind, "topic");
  assert.equal(classifyEditorInput("https://example.com/story\nركز على الجانب الاقتصادي").kind, "topic");
  assert.equal(classifyEditorInput("https://example.com/story\n" + arabicArticle).kind, "article");
});

test("non-http links and bare words are not urls", () => {
  assert.equal(classifyEditorInput("ftp://example.com/file").kind, "topic");
  assert.equal(classifyEditorInput("example.com").kind, "topic");
});

test("an instruction followed by a pasted article is an article that keeps the whole text", () => {
  const input = `حوّل هذا المقال لتقرير:\n\n${arabicArticle}`;
  const result = classifyEditorInput(input);
  assert.equal(result.kind, "article");
  assert.equal(result.kind === "article" && result.text, input);
});

test("cleanPastedArticle normalises CRLF and trims trailing spaces", () => {
  assert.equal(cleanPastedArticle("one  \r\ntwo \t\r\nthree\r"), "one\ntwo\nthree");
});

test("cleanPastedArticle collapses blank-line runs to one blank line", () => {
  assert.equal(cleanPastedArticle("a\n\n\n\n\nb\n\nc"), "a\n\nb\n\nc");
  assert.equal(cleanPastedArticle("a\n \n\t\n \nb"), "a\n\nb");
});

test("cleanPastedArticle collapses runs of spaces and tabs", () => {
  assert.equal(cleanPastedArticle("a   b\t\tc \t d"), "a b c d");
});

test("cleanPastedArticle drops exact consecutive duplicate lines only", () => {
  assert.equal(cleanPastedArticle("title\ntitle\nbody\ntitle"), "title\nbody\ntitle");
  assert.equal(cleanPastedArticle("x\n\nx"), "x\n\nx");
});

test("cleanPastedArticle drops zero-width characters", () => {
  assert.equal(cleanPastedArticle("a​b‌c‍d﻿e⁠f"), "abcdef");
});

test("cleanPastedArticle keeps Arabic text, punctuation and diacritics intact", () => {
  const text = "قَالَ الوزيرُ: «لن نتراجع»، وأضاف؟ نعم؛ ثم صمتَ…\n\nالفقرة الثانية.";
  assert.equal(cleanPastedArticle(text), text);
});

test("cleanPastedArticle does not truncate or reorder", () => {
  const lines = Array.from({ length: 400 }, (_, i) => `سطر رقم ${i}`);
  assert.equal(cleanPastedArticle(lines.join("\n")), lines.join("\n"));
});
