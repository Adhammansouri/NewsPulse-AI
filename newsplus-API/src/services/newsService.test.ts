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

function socialReply(overrides: Record<string, unknown> = {}) {
  const words = (count: number) => Array.from({ length: count }, () => "كلمة").join(" ");
  return {
    thread: "خيط القصة",
    hook: "الحوثيون يتبنون قصف برج الفيصلية",
    lead: words(50),
    axes: Array.from({ length: 4 }, (_, index) => ({ heading: `محور ${index + 1}`, body: words(70) })),
    closing: words(20),
    hashtags: ["#الرياض", "#الحوثيون", "#برج_الفيصلية"],
    altHooks: ["مسيّرة تضرب برج الفيصلية", "الرياض: أضرار طفيفة في البرج"],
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

test("a pasted article is the evidence itself: no web search, filed as a report in axes", async () => {
  const { copy, calls, packet } = await socialRun(pastedArticle, [socialReply()]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].schemaName, "social_report");
  assert.equal(calls[0].webSearch, false);
  assert.match(calls[0].input, /the editor pasted this article/);
  assert.doesNotMatch(calls[0].input, /Topic:/);
  assert.match(packet, /^Article text pasted by the editor:/);
  assert.equal(copy.format, "social");
  assert.equal(copy.title, "الحوثيون يتبنون قصف برج الفيصلية");
  assert.equal(copy.summary.split("\n\n").length, 6);
  assert.match(copy.summary, /\n\nمحور 1\n/);
  assert.deepEqual(copy.bullets.slice(0, 3), ["#الرياض", "#الحوثيون", "#برج_الفيصلية"]);
});

test("a short idea is still a topic the model searches for", async () => {
  const { calls, packet } = await socialRun("قمة المناخ في البرازيل", [socialReply()]);
  assert.equal(calls[0].webSearch, true);
  assert.equal(packet, "Topic: قمة المناخ في البرازيل");
});

test("a thin draft goes back once with the desk's note, and the fuller report is filed", async () => {
  const thin = socialReply({ axes: [{ heading: "محور", body: "قصير" }, { heading: "محور", body: "قصير" }, { heading: "محور", body: "قصير" }], lead: "قصير", closing: "" });
  const { copy, calls } = await socialRun(pastedArticle, [thin, socialReply()]);
  assert.equal(calls.length, 2);
  assert.match(calls[1].input, /# Desk note/);
  assert.ok(copy.summary.split(/\s+/).length > 200);
});

test("a failed retry keeps the first draft instead of failing the request", async () => {
  const thin = socialReply({ axes: [{ heading: "محور", body: "قصير" }, { heading: "محور", body: "قصير" }, { heading: "محور", body: "قصير" }] });
  const { copy, calls } = await socialRun(pastedArticle, [thin, new Error("upstream")]);
  assert.equal(calls.length, 2);
  assert.match(copy.summary, /قصير/);
});
