import assert from "node:assert/strict";
import { test } from "node:test";
import type { OpenAIClient } from "../ai/openaiClient.js";
import { newsSummarizeBodySchema } from "../schemas/news.schema.js";
import { EditorialWorkspaceStore } from "./editorialWorkspaceStore.js";
import type { NewsAggregator } from "./newsAggregator.js";
import { NewsService } from "./newsService.js";

const feedItems = Array.from({ length: 10 }, (_, index) => ({
  id: `item-${index + 1}`,
  title: `Story ${index + 1}`,
  excerpt: `Excerpt ${index + 1}`,
  publishedAt: new Date(0).toISOString(),
  breaking: false,
  topic: "other" as const,
  sources: [{ id: "wire", name: "Wire", url: `https://example.com/${index + 1}` }],
}));

async function briefingStories(itemIds?: string[]) {
  let input = "";
  const openai = { async completeJson(options: Parameters<OpenAIClient["completeJson"]>[0]) {
    input = options.input;
    return options.parse({ title: "Briefing", dek: "", summary: "Summary", bullets: [], sources: [], language: "en" });
  } } as unknown as OpenAIClient;
  const aggregator = { async getFeed() { return { fetchedAt: new Date(0).toISOString(), items: feedItems }; } } as unknown as NewsAggregator;
  const workspace = new EditorialWorkspaceStore(":memory:");
  try {
    await new NewsService({ aggregator, openai, workspace }).summarize({ briefing: true, language: "en", itemIds }, "editor-1");
  } finally { workspace.close(); }
  return [...input.matchAll(/^\d+\. (Story \d+)$/gm)].map((match) => match[1]);
}

test("briefing puts pinned items first in request order, de-duplicated, skipping unknown ids", async () => {
  assert.deepEqual(
    await briefingStories(["item-9", "item-3", "item-9", "missing-item", "item-7"]),
    ["Story 9", "Story 3", "Story 7", "Story 1", "Story 2", "Story 4", "Story 5", "Story 6"],
  );
});

test("briefing without pins keeps the feed's top eight in feed order", async () => {
  const topEight = feedItems.slice(0, 8).map((item) => item.title);
  assert.deepEqual(await briefingStories(), topEight);
  assert.deepEqual(await briefingStories([]), topEight);
});

test("briefing itemIds accept up to eight non-empty ids", () => {
  assert.ok(newsSummarizeBodySchema.safeParse({ briefing: true, itemIds: feedItems.slice(0, 8).map((item) => item.id) }).success);
  for (const itemIds of [feedItems.slice(0, 9).map((item) => item.id), [""], ["   "], ["x".repeat(65)], [42]]) {
    assert.equal(newsSummarizeBodySchema.safeParse({ briefing: true, itemIds }).success, false, JSON.stringify(itemIds));
  }
});

const pastedArticle = [
  "الحوثيون يتبنون قصف برج الفيصلية في الرياض",
  "",
  Array.from({ length: 30 }, (_, index) => `قال المتحدث في البيان رقم ${index + 1} إن الهجوم وقع صباح الأحد في الرياض.`).join(" "),
].join("\n");

/** A beat of `cards` two-line cards («كلمة كلمة» / «كلمة كلمة»): 4 words a card. */
const beat = (cards: number, focus = "محور") => ({
  focus,
  cards: Array.from({ length: cards }, () => ["كلمة كلمة", "كلمة كلمة"]),
});

function socialReply(overrides: Record<string, unknown> = {}) {
  return {
    angle: "من يقف خلف الهجوم على البرج؟",
    title: "الحوثيون يتبنون قصف برج الفيصلية.. فماذا حدث في الرياض؟",
    cover: ["برج الفيصلية", "تحت النار!"],
    scene: "مشاهد برج الفيصلية في الرياض",
    beats: [{ focus: "الخطاف", cards: [["في قلب الرياض", "هذه المرة.."], ["برج الفيصلية!"]] }, beat(8), beat(8), beat(8), beat(8)],
    altCovers: [["مسيّرة", "فوق الرياض"], ["البرج", "والبيان"]],
    hashtags: ["#الرياض", "#الحوثيون", "#برج_الفيصلية"],
    sources: [],
    language: "ar",
    ...overrides,
  };
}

async function socialRun(input: string, replies: Array<Record<string, unknown> | Error>) {
  const calls: Array<{ input: string; webSearch?: boolean; schemaName: string }> = [];
  const openai = { async completeJson(options: Parameters<OpenAIClient["completeJson"]>[0]) {
    calls.push({ input: options.input, webSearch: options.webSearch, schemaName: options.schemaName });
    const reply = replies[Math.min(calls.length - 1, replies.length - 1)];
    if (reply instanceof Error) throw reply;
    return options.parse(reply);
  } } as unknown as OpenAIClient;
  const aggregator = {} as NewsAggregator;
  const workspace = new EditorialWorkspaceStore(":memory:");
  try {
    const copy = await new NewsService({ aggregator, openai, workspace }).summarize({ input, format: "social", language: "ar" }, "editor-1");
    const packet = workspace.getConversation(copy.conversationId!).sourcePacket;
    return { copy, calls, packet };
  } finally { workspace.close(); }
}

test("a pasted article is the evidence itself: no web search, filed as a post in screen cards", async () => {
  const { copy, calls, packet } = await socialRun(pastedArticle, [socialReply()]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].schemaName, "social_post");
  assert.equal(calls[0].webSearch, false);
  assert.match(calls[0].input, /the editor pasted this article/);
  assert.match(calls[0].input, /SOCIAL POST in the newsroom's house style/);
  assert.doesNotMatch(calls[0].input, /Topic:/);
  assert.match(packet, /^Article text pasted by the editor:/);
  assert.equal(copy.format, "social");
  assert.equal(copy.title, "الحوثيون يتبنون قصف برج الفيصلية.. فماذا حدث في الرياض؟");
  assert.equal(copy.dek, "برج الفيصلية\nتحت النار!");
  assert.ok(copy.summary.startsWith("((مشاهد برج الفيصلية في الرياض))\n\nفي قلب الرياض\nهذه المرة..\n\nبرج الفيصلية!\n\n"));
  assert.equal(copy.summary.split("\n\n").length, 1 + 2 + 32);
  assert.deepEqual(copy.bullets, ["#الرياض", "#الحوثيون", "#برج_الفيصلية", "مسيّرة\nفوق الرياض", "البرج\nوالبيان"]);
});

test("the team's saved samples reach the social post, never the desk copy", async () => {
  const run = async (format: "social" | "desk") => {
    const inputs: string[] = [];
    const openai = { async completeJson(options: Parameters<OpenAIClient["completeJson"]>[0]) {
      inputs.push(options.input);
      return options.parse(format === "social" ? socialReply() : { title: "عنوان", dek: "", summary: "نص", bullets: [], sources: [], language: "ar" });
    } } as unknown as OpenAIClient;
    const workspace = new EditorialWorkspaceStore(":memory:");
    workspace.createMemoryRule({ instruction: "اكتب السوشيال بسطور قصيرة وأسئلة تفتح المحاور.", rationale: "-", status: "approved", createdBy: "editor-1", sample: "عنوان النشر:\nسطر من نموذج الفريق" });
    try {
      await new NewsService({ aggregator: {} as NewsAggregator, openai, workspace }).summarize({ input: pastedArticle, format, language: "ar" }, "editor-1");
    } finally { workspace.close(); }
    return inputs[0];
  };
  const social = await run("social");
  assert.match(social, /style samples saved by the team/);
  assert.match(social, /<<<STYLE 1\nعنوان النشر:\nسطر من نموذج الفريق\nSTYLE>>>/);
  assert.match(social, /اكتب السوشيال بسطور قصيرة/);
  const desk = await run("desk");
  assert.doesNotMatch(desk, /STYLE 1/);
  assert.match(desk, /اكتب السوشيال بسطور قصيرة/);
});

test("a short idea is still a topic the model searches for", async () => {
  const { calls, packet } = await socialRun("قمة المناخ في البرازيل", [socialReply()]);
  assert.equal(calls[0].webSearch, true);
  assert.equal(packet, "Topic: قمة المناخ في البرازيل");
});

test("a thin draft goes back once with the desk's note, and the fuller post is filed", async () => {
  const thin = socialReply({ beats: [beat(1, "قصير"), beat(1), beat(1)] });
  const { copy, calls } = await socialRun(pastedArticle, [thin, socialReply()]);
  assert.equal(calls.length, 2);
  assert.match(calls[1].input, /# Desk note/);
  assert.ok(copy.summary.split(/\s+/).length > 120);
});

test("an article cut into lines goes back once as article lines", async () => {
  const article = socialReply({
    beats: [{ focus: "خبر", cards: Array.from({ length: 30 }, () => ["قال المتحدث باسم الجماعة في بيان صباح الأحد إن الهجوم استهدف البرج"]) }],
  });
  const { calls } = await socialRun(pastedArticle, [article, socialReply()]);
  assert.equal(calls.length, 2);
  assert.match(calls[1].input, /reads like an article/);
});

test("a failed retry keeps the first draft instead of failing the request", async () => {
  const thin = socialReply({ beats: [beat(1, "قصير"), { focus: "", cards: [["قصير جداً"]] }, beat(1)] });
  const { copy, calls } = await socialRun(pastedArticle, [thin, new Error("upstream")]);
  assert.equal(calls.length, 2);
  assert.match(copy.summary, /قصير جداً/);
});
