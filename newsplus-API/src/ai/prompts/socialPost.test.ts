import assert from "node:assert/strict";
import { test } from "node:test";
import { isSocialPostText } from "@newsplus/shared";
import {
  HOUSE_POST,
  LINE_MAX_WORDS,
  SOCIAL_POST_STANDARD_BAND,
  betterSocialDraft,
  composeSocialPost,
  normalizeHashtag,
  socialPostBand,
  socialPostJsonSchema,
  socialPostProblems,
  socialPostShortfall,
  socialPostSpec,
  socialPostView,
  socialRevisionJsonSchema,
  swapCover,
  usableSources,
  wrapLine,
} from "./socialPost.js";

/** A card of `words` words on one line. */
const card = (words: number, word = "كلمة") => [Array.from({ length: words }, () => word).join(" ")];

const post = {
  title: "الأردن يطلق حملة تطعيم ضد الحصبة.. فما الذي يقلق السلطات؟",
  cover: ["الحصبة", "تعود!"],
  scene: "((مراكز تطعيم في عمّان))",
  beats: [
    { focus: "الخطاف", cards: [["46 إصابة", "في شهر واحد!"], ["- والحملة تبدأ", "يوم 15."]] },
    { focus: "", cards: [["أما الأرقام؟"], [" ", ""]] },
  ],
  altCovers: [["1.2 مليون طفل", "في حملة واحدة"], ["الحصبة", "تعود!"], ["#46 إصابة", "في شهر"]],
  hashtags: ["#الأردن", "حملة تطعيم", "#عاجل", "#الأردن"],
};

test("the text is the ((shot cue)) then one block per card, its lines kept; markers and full stops go, «..» stays", () => {
  const copy = composeSocialPost(post);
  assert.equal(copy.summary, ["((مراكز تطعيم في عمّان))", "46 إصابة\nفي شهر واحد!", "والحملة تبدأ\nيوم 15", "أما الأرقام؟"].join("\n\n"));
  assert.equal(copy.title, "الأردن يطلق حملة تطعيم ضد الحصبة.. فما الذي يقلق السلطات؟");
  assert.equal(copy.dek, "الحصبة\nتعود!");
  assert.ok(isSocialPostText(copy.summary));
});

test("bullets keep the app's contract: clean hashtags, then alternate covers that differ from the cover", () => {
  const { bullets } = composeSocialPost(post);
  assert.deepEqual(bullets, ["#الأردن", "#حملة_تطعيم", "1.2 مليون طفل\nفي حملة واحدة", "46 إصابة\nفي شهر"]);
});

test("no shot cue, no opening line", () => {
  assert.ok(!composeSocialPost({ ...post, scene: " " }).summary.startsWith("(("));
});

test("hashtags lose spaces and punctuation, and generic tags are dropped", () => {
  assert.equal(normalizeHashtag("# برج الفيصلية "), "#برج_الفيصلية");
  assert.equal(normalizeHashtag("＃يو-بي-إس"), "#يوبيإس");
  assert.equal(normalizeHashtag("#Breaking"), "");
  assert.equal(normalizeHashtag("ترند"), "");
});

test("a line far over the limit breaks at a phrase boundary near its middle; a short one is kept", () => {
  assert.deepEqual(wrapLine("ترامب دعا قادة أكثر من 12 دولة"), ["ترامب دعا قادة أكثر من 12 دولة"]);
  const lines = wrapLine("أعلنت وزارة الصحة الأردنية الأحد حملة تطعيم وطنية ضد الحصبة في كل المحافظات");
  assert.ok(lines.length >= 2);
  assert.ok(lines.every((line) => line.split(" ").length <= LINE_MAX_WORDS + 2));
  assert.equal(lines.join(" "), "أعلنت وزارة الصحة الأردنية الأحد حملة تطعيم وطنية ضد الحصبة في كل المحافظات");
});

test("the client's own post is the gold: short lines, cards, and it reads as a post", () => {
  const lines = HOUSE_POST.text.split("\n").filter((line) => line.trim() && !line.startsWith("(("));
  assert.ok(lines.every((line) => line.split(/\s+/).length <= LINE_MAX_WORDS));
  assert.ok(Array.from(HOUSE_POST.title).length <= 120);
  assert.ok(isSocialPostText(HOUSE_POST.text));
  const spec = socialPostSpec(SOCIAL_POST_STANDARD_BAND);
  assert.ok(spec.includes(HOUSE_POST.text));
  assert.match(spec, /هادا اسلوبنا/);
  assert.match(spec, /120–180 words/);
  assert.match(spec, /4–6 beats/);
  assert.match(spec, /An article cut into lines/);
});

test("the spec keeps the post on the headline's story and names every person with their role (live run, 2026-12-16)", () => {
  const spec = socialPostSpec(socialPostBand(1_200));
  assert.match(spec, /Follow the story the headline tells/);
  assert.match(spec, /Never a bare surname/);
  assert.match(spec, /حاكم مصرف لبنان كريم سعيد/);
  assert.ok(socialPostBand(1_200).max <= 200);
});

test("a report in paragraphs (the drafts before the house style) is not a post", () => {
  const paragraph = Array.from({ length: 50 }, () => "كلمة").join(" ");
  assert.equal(isSocialPostText(`${paragraph}\n\nعنوان محور\n${paragraph}`), false);
  assert.equal(isSocialPostText(""), false);
});

test("a long article gets more beats, a short one is never padded, search uses the standard band", () => {
  assert.deepEqual(socialPostBand(null), SOCIAL_POST_STANDARD_BAND);
  const long = socialPostBand(1_200);
  const medium = socialPostBand(500);
  const short = socialPostBand(120);
  assert.ok(long.min > medium.min && medium.min > short.min);
  assert.ok(long.beats.min >= 5);
  assert.ok(short.max <= 85);
  for (const band of [long, medium, short, socialPostBand(250), socialPostBand(60)]) {
    assert.ok(band.min < band.max);
    assert.ok(band.beats.min >= 3 && band.beats.min <= band.beats.max);
  }
});

test("the schema enforces beats and two-line cards; a revision may reshape the beats", () => {
  const band = socialPostBand(900);
  const beats = socialPostJsonSchema(band).properties.beats as {
    minItems: number;
    maxItems: number;
    items: { properties: { cards: { items: { maxItems: number } } } };
  };
  assert.equal(beats.minItems, band.beats.min);
  assert.equal(beats.maxItems, band.beats.max);
  assert.equal(beats.items.properties.cards.items.maxItems, 2);
  const revisionBeats = socialRevisionJsonSchema.properties.beats as { minItems: number };
  assert.equal(revisionBeats.minItems, 1);
  assert.ok(socialRevisionJsonSchema.required.includes("memoryPropose"));
});

const draft = (overrides: Partial<{ title: string; cover: string[]; beats: { focus: string; cards: string[][] }[] }> = {}) => ({
  title: "الأردن يطلق حملة تطعيم ضد الحصبة.. فما الذي يقلق السلطات؟",
  cover: ["الحصبة", "تعود!"],
  beats: Array.from({ length: 5 }, () => ({ focus: "محور", cards: Array.from({ length: 8 }, () => [...card(2), ...card(2)]) })),
  ...overrides,
});

test("a full post in screen cards is filed as is", () => {
  assert.equal(socialPostShortfall(draft(), socialPostBand(900)), null);
});

test("an article cut into lines is sent back as article lines", () => {
  const article = draft({ beats: [{ focus: "خبر", cards: Array.from({ length: 12 }, () => card(14)) }] });
  const note = socialPostShortfall(article, socialPostBand(900));
  assert.ok(note);
  assert.match(note, /reads like an article/);
});

test("a thin post, a long cover and a long title are sent back", () => {
  const band = socialPostBand(900);
  const problems = socialPostProblems(
    draft({
      title: "عنوان ".repeat(40).trim(),
      cover: ["غلاف طويل جداً يشرح القصة كلها", "بدل ما يكون صورة ذهنية واحدة"],
      beats: [{ focus: "", cards: [card(3), card(3)] }],
    }),
    band,
  );
  assert.equal(problems.length, 3);
  assert.match(problems.join(" "), /band is 140–200/);
  assert.match(problems.join(" "), /cover has/);
  assert.match(problems.join(" "), /title has/);
});

test("talk about the pasted document is sent back; «النصر» and «النصف» are not", () => {
  const band = socialPostBand(900);
  const ending = (line: string) => draft({ beats: [...draft().beats, { focus: "خاتمة", cards: [[line]] }] });
  for (const line of ["ولم يتضمن النص حصيلة", "وبحسب المقال تأخر الإعلان", "لم يحدد المصدر موعداً"]) {
    assert.equal(socialPostProblems(ending(line), band).length, 1, line);
  }
  for (const line of ["وفاز النصر بثلاثة أهداف", "تراجع العدد إلى النصف", "نشرت الرئاسة نص الاتفاق"]) {
    assert.deepEqual(socialPostProblems(ending(line), band), [], line);
  }
});

test("of a draft and its retry, the one with fewer problems is filed, then the fuller one", () => {
  const band = socialPostBand(900);
  const clean = draft();
  const meta = draft({ cover: ["ولم يتضمن النص حصيلة"] });
  const longer = draft({ beats: [...clean.beats, { focus: "", cards: [card(3)] }] });
  assert.equal(betterSocialDraft(meta, clean, band), clean);
  assert.equal(betterSocialDraft(clean, longer, band), longer);
});

test("only sources with a real http(s) link are kept", () => {
  assert.deepEqual(
    usableSources([
      { name: " BBC News عربي ", url: "https://www.bbc.com/arabic/x" },
      { name: "النص الملصق", url: "" },
      { name: "Wire", url: "example.com/story" },
    ]),
    [{ name: "BBC News عربي", url: "https://www.bbc.com/arabic/x" }],
  );
});

const stored = {
  title: "عنوان النشر",
  dek: "الحصبة\nتعود!",
  summary: "((مراكز تطعيم))\n\n46 إصابة\nفي شهر واحد!",
  bullets: ["#الأردن", "1.2 مليون طفل\nفي حملة واحدة", "46 إصابة\nفي شهر"],
  sources: [],
};

test("the revision desk reads the post in its parts; an older report says it must be rebuilt", () => {
  const view = socialPostView(stored);
  assert.deepEqual(view, {
    title: "عنوان النشر",
    cover: ["الحصبة", "تعود!"],
    text: stored.summary,
    hashtags: ["#الأردن"],
    altCovers: [["1.2 مليون طفل", "في حملة واحدة"], ["46 إصابة", "في شهر"]],
    sources: [],
  });
  const legacy = socialPostView({ ...stored, dek: "خيط القصة", summary: Array.from({ length: 50 }, () => "كلمة").join(" ") });
  assert.match(String((legacy as { shape?: string }).shape), /older report/);
  assert.ok(!("cover" in legacy));
});

test("«استبدل الكوفر بـ: …» swaps the alternate with the cover, with no model call", () => {
  const swapped = swapCover(stored, "استبدل الكوفر بـ: 46 إصابة\nفي شهر");
  assert.ok(swapped);
  assert.equal(swapped.dek, "46 إصابة\nفي شهر");
  assert.deepEqual(swapped.bullets, ["#الأردن", "1.2 مليون طفل\nفي حملة واحدة", "الحصبة\nتعود!"]);
  assert.equal(swapCover(stored, "استبدل الكوفر بـ: كوفر غير موجود"), null);
  assert.equal(swapCover(stored, "اجعل الكوفر سؤالاً"), null);
});
