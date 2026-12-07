import assert from "node:assert/strict";
import { test } from "node:test";
import {
  SOCIAL_REPORT_STANDARD_BAND,
  composeSocialReport,
  normalizeHashtag,
  socialReportBand,
  socialReportJsonSchema,
  betterSocialDraft,
  socialReportProblems,
  socialReportShortfall,
  socialReportSpec,
  socialRevisionJsonSchema,
  usableSources,
} from "./socialReport.js";

const paragraph = (words: number, word = "كلمة") => Array.from({ length: words }, () => word).join(" ");

const report = {
  thread: "حملة تطعيم وطنية بعد أسوأ تفشٍّ شهري.",
  hook: "الأردن يطلق حملة تطعيم ضد الحصبة.",
  lead: "أعلنت وزارة الصحة الأردنية حملة تطعيم.",
  axes: [
    { heading: "١- من الزرقاء إلى عمّان:", body: "رُصدت الحالات الأولى\nفي الزرقاء." },
    { heading: "", body: "تنطلق الحملة في 15 من الشهر." },
    { heading: "**لماذا تقلق السلطات؟**", body: "" },
  ],
  closing: "ودعت الوزارة الأهالي إلى مراجعة المراكز.",
  hashtags: ["#الأردن", "حملة تطعيم", "#عاجل", "#الأردن"],
  altHooks: ["#46 إصابة تدفع الأردن إلى حملة.", "الأردن يطلق حملة تطعيم ضد الحصبة", "1.2 مليون طفل تستهدفهم الحملة"],
};

test("the body is the lead, each axis as a heading line over its paragraph, then the closing; empty axes drop", () => {
  const copy = composeSocialReport(report);
  assert.equal(
    copy.summary,
    [
      "أعلنت وزارة الصحة الأردنية حملة تطعيم.",
      "من الزرقاء إلى عمّان\nرُصدت الحالات الأولى في الزرقاء.",
      "تنطلق الحملة في 15 من الشهر.",
      "ودعت الوزارة الأهالي إلى مراجعة المراكز.",
    ].join("\n\n"),
  );
  assert.equal(copy.title, "الأردن يطلق حملة تطعيم ضد الحصبة");
  assert.equal(copy.dek, "حملة تطعيم وطنية بعد أسوأ تفشٍّ شهري.");
});

test("bullets keep the app's contract: clean hashtags first, then alternate hooks that differ from the hook", () => {
  const { bullets } = composeSocialReport(report);
  assert.deepEqual(bullets, ["#الأردن", "#حملة_تطعيم", "46 إصابة تدفع الأردن إلى حملة", "1.2 مليون طفل تستهدفهم الحملة"]);
});

test("hashtags lose spaces and punctuation, and generic tags are dropped", () => {
  assert.equal(normalizeHashtag("# برج الفيصلية "), "#برج_الفيصلية");
  assert.equal(normalizeHashtag("＃يو-بي-إس"), "#يوبيإس");
  assert.equal(normalizeHashtag("#Breaking"), "");
  assert.equal(normalizeHashtag("ترند"), "");
  assert.equal(normalizeHashtag("#"), "");
});

test("a long article gets a full report, a short one is never padded, search uses the standard band", () => {
  assert.deepEqual(socialReportBand(null), SOCIAL_REPORT_STANDARD_BAND);
  const long = socialReportBand(1_200);
  const medium = socialReportBand(500);
  const short = socialReportBand(120);
  assert.ok(long.min > medium.min && medium.min > short.min);
  assert.ok(long.axes.min >= 4);
  assert.ok(short.max < 200);
  for (const band of [long, medium, short, socialReportBand(250)]) {
    assert.ok(band.min < band.max);
    assert.ok(band.axes.min >= 2 && band.axes.min <= band.axes.max);
  }
});

test("the schema enforces the band's axis count; a revision may reshape it", () => {
  const band = socialReportBand(900);
  const axes = socialReportJsonSchema(band).properties.axes as { minItems: number; maxItems: number };
  assert.equal(axes.minItems, band.axes.min);
  assert.equal(axes.maxItems, band.axes.max);
  const revisionAxes = socialRevisionJsonSchema.properties.axes as { minItems: number };
  assert.equal(revisionAxes.minItems, 0);
  assert.ok(socialRevisionJsonSchema.required.includes("memoryPropose"));
});

test("the spec carries the band, the axes rules, a gold report and the rejected notes style", () => {
  const spec = socialReportSpec({ min: 300, max: 430, axes: { min: 4, max: 5 } });
  assert.match(spec, /300–430 words/);
  assert.match(spec, /4–5 axes/);
  assert.match(spec, /محاور/);
  assert.match(spec, /\[heading\]/);
  assert.match(spec, /Notes:/);
  assert.match(spec, /no emoji/);
});

test("a thin draft is sent back once with what was short; a full one is filed", () => {
  const band = socialReportBand(900);
  const thin = { hook: "خطاف", lead: paragraph(40), axes: [{ heading: "أ", body: paragraph(12) }], closing: paragraph(10) };
  const note = socialReportShortfall(thin, band);
  assert.ok(note);
  assert.match(note, /band is 340–460/);
  assert.match(note, /developed paragraph/);
  const full = {
    hook: "خطاف",
    lead: paragraph(50),
    axes: Array.from({ length: 4 }, () => ({ heading: "محور", body: paragraph(70) })),
    closing: paragraph(20),
  };
  assert.equal(socialReportShortfall(full, band), null);
});

test("only sources with a real http(s) link are kept", () => {
  assert.deepEqual(
    usableSources([
      { name: " BBC News عربي ", url: "https://www.bbc.com/arabic/x" },
      { name: "النص الملصق", url: "" },
      { name: "", url: "https://example.com" },
      { name: "Wire", url: "example.com/story" },
    ]),
    [{ name: "BBC News عربي", url: "https://www.bbc.com/arabic/x" }],
  );
});

const fullDraft = (closing = "ودعت الوزارة الأهالي إلى مراجعة المراكز الصحية.") => ({
  hook: "خطاف",
  lead: paragraph(50),
  axes: Array.from({ length: 4 }, () => ({ heading: "محور", body: paragraph(70) })),
  closing,
});

test("talk about the pasted document is sent back; «النصر» and «النصف» are not", () => {
  const band = socialReportBand(900);
  for (const closing of ["ولم يتضمن النص حصيلة نهائية.", "وبحسب المقال، تأخر الإعلان.", "لم يحدد المصدر موعداً."]) {
    assert.equal(socialReportProblems(fullDraft(closing), band).length, 1, closing);
  }
  for (const closing of ["وفاز النصر بثلاثة أهداف.", "تراجع العدد إلى النصف.", "نشرت الرئاسة نص الاتفاق."]) {
    assert.deepEqual(socialReportProblems(fullDraft(closing), band), [], closing);
  }
});

test("of a draft and its retry, the one with fewer problems is filed, then the fuller one", () => {
  const band = socialReportBand(900);
  const meta = fullDraft("ولم يتضمن النص حصيلة.");
  const clean = fullDraft();
  const thin = { ...clean, axes: clean.axes.slice(0, 1) };
  assert.equal(betterSocialDraft(meta, clean, band), clean);
  assert.equal(betterSocialDraft(clean, thin, band), clean);
  const longer = { ...clean, closing: `${clean.closing} ${paragraph(10)}` };
  assert.equal(betterSocialDraft(clean, longer, band), longer);
});

test("a report never outgrows its source", () => {
  const band = socialReportBand(200);
  assert.ok(band.max <= 160);
  assert.ok(band.min < band.max);
});

test("a draft far past its band is sent back to cut repetition", () => {
  const band = socialReportBand(400);
  const long = { hook: "خطاف", lead: paragraph(60), axes: Array.from({ length: 4 }, () => ({ heading: "محور", body: paragraph(110) })), closing: paragraph(30) };
  const problems = socialReportProblems(long, band);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /over the band/);
});
