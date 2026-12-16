import assert from "node:assert/strict";
import { test } from "node:test";
import type { OpenAIClient } from "../ai/openaiClient.js";
import { AppError } from "../utils/errors.js";
import { EditorialConversationService } from "./editorialConversationService.js";
import { EditorialWorkspaceStore } from "./editorialWorkspaceStore.js";

test("a delayed revision cannot overwrite a newer edit or restored version", async () => {
  const workspace = new EditorialWorkspaceStore(":memory:");
  const copy = { title: "Source headline", dek: "", summary: "Source copy", bullets: [], sources: [], language: "en" as const, format: "desk" as const };
  const initial = workspace.createConversation({ title: copy.title, format: "desk", language: "en", sourcePacket: "Source evidence", copy, createdBy: "editor-1" });
  let finish: (value: unknown) => void = () => assert.fail("AI request was not started");
  const ai = { async completeJson(options: Parameters<OpenAIClient["completeJson"]>[0]) {
    return options.parse(await new Promise((resolve) => { finish = resolve; }));
  } } as unknown as OpenAIClient;
  const service = new EditorialConversationService({ openai: ai, workspace });
  try {
    const delayed = service.revise(initial.id, "Shorten the copy", "editor-1");
    const newer = workspace.addVersion({ conversationId: initial.id, copy: { ...copy, title: "Newer approved headline" }, note: "Manual edit", createdBy: "editor-2" });
    finish({ ...copy, title: "Stale AI headline", note: "Shortened", memoryPropose: false, memoryInstruction: "", memoryRationale: "" });
    await assert.rejects(delayed, (error: unknown) => error instanceof AppError && error.statusCode === 409);
    assert.equal(workspace.getConversation(initial.id).currentVersionId, newer.currentVersionId);
    assert.equal(workspace.getConversation(initial.id).copy.title, "Newer approved headline");
    assert.equal(workspace.getConversation(initial.id).versionCount, 2);
  } finally { workspace.close(); }
});

/** A social post as stored (title = عنوان النشر, dek = الكوفر, summary = the cards). */
const socialCopy = {
  title: "عنوان النشر",
  dek: "الكوفر\nالأول!",
  summary: "((لقطة))\n\nسطر أول\nفي الكارت\n\nسطر ثان",
  bullets: ["#وسم", "كوفر\nبديل", "كوفر آخر"],
  sources: [],
  language: "ar" as const,
  format: "social" as const,
};

function socialRevision(overrides: Record<string, unknown> = {}) {
  return {
    angle: "الخيط",
    title: "عنوان أقوى",
    cover: ["كوفر", "جديد!"],
    scene: "لقطة",
    beats: [
      { focus: "الخطاف", cards: [["سطر جديد", "بأسلوب الغرفة.."], ["فماذا حدث؟"]] },
      { focus: "الخاتمة", cards: [["فهل تنجح الخطة؟"]] },
    ],
    altCovers: [["بديل", "أول"], ["بديل ثان"]],
    hashtags: ["#وسم", "#وسم_ثان", "#ثالث"],
    sources: [{ name: "مصدر", url: "" }],
    language: "ar",
    note: "أعدت كتابة النص",
    memoryPropose: false,
    memoryInstruction: "",
    memoryRationale: "",
    ...overrides,
  };
}

async function reviseSocial(instruction: string, replies: Array<Record<string, unknown>>, setup?: (workspace: EditorialWorkspaceStore) => void) {
  const workspace = new EditorialWorkspaceStore(":memory:");
  setup?.(workspace);
  const initial = workspace.createConversation({ title: socialCopy.title, format: "social", language: "ar", sourcePacket: "Article text pasted by the editor:\n\nنص", copy: socialCopy, createdBy: "editor-1" });
  const calls: Array<{ schemaName: string; instructions: string; input: string }> = [];
  const ai = { async completeJson(options: Parameters<OpenAIClient["completeJson"]>[0]) {
    calls.push({ schemaName: options.schemaName, instructions: options.instructions, input: options.input });
    return options.parse(replies[Math.min(calls.length - 1, replies.length - 1)]);
  } } as unknown as OpenAIClient;
  const service = new EditorialConversationService({ openai: ai, workspace });
  try {
    const revised = await service.revise(initial.id, instruction, "editor-1");
    return { revised, calls, pending: workspace.listMemoryRules("pending") };
  } finally { workspace.close(); }
}

test("a social post is revised in its own parts and the cards are composed again", async () => {
  const { revised, calls } = await reviseSocial("خليه سوشيال أكتر", [socialRevision()]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].schemaName, "social_revision");
  assert.match(calls[0].instructions, /Revising a social post/);
  assert.match(calls[0].instructions, /The editor's instruction for this turn/);
  assert.match(calls[0].input, /"cover": \[\n\s+"الكوفر",\n\s+"الأول!"/);
  assert.equal(revised.copy.title, "عنوان أقوى");
  assert.equal(revised.copy.dek, "كوفر\nجديد!");
  assert.equal(revised.copy.summary, "((لقطة))\n\nسطر جديد\nبأسلوب الغرفة..\n\nفماذا حدث؟\n\nفهل تنجح الخطة؟");
  assert.deepEqual(revised.copy.bullets, ["#وسم", "#وسم_ثان", "#ثالث", "بديل\nأول", "بديل ثان"]);
  assert.deepEqual(revised.copy.sources, []);
  assert.equal(revised.copy.format, "social");
});

test("a note about the text that comes back with the same text is sent back once", async () => {
  const same = socialRevision({ title: "عنوان جديد فقط", beats: [{ focus: "", cards: [["سطر أول", "في الكارت"], ["سطر ثان"]] }] });
  const { revised, calls } = await reviseSocial("اكتبه بأسلوب أقرب للفيديو", [same, socialRevision()]);
  assert.equal(calls.length, 2);
  assert.match(calls[1].input, /came back with the body \(النص\) as it was/);
  assert.match(revised.copy.summary, /سطر جديد/);
});

test("a note about the title alone may leave the text as it was", async () => {
  const same = socialRevision({ title: "عنوان أقصر", beats: [{ focus: "", cards: [["سطر أول", "في الكارت"], ["سطر ثان"]] }] });
  const { revised, calls } = await reviseSocial("قصّر العنوان", [same]);
  assert.equal(calls.length, 1);
  assert.equal(revised.copy.title, "عنوان أقصر");
});

test("«استبدل الكوفر بـ: …» swaps the cover at once, with no model call", async () => {
  const { revised, calls } = await reviseSocial("استبدل الكوفر بـ: كوفر\nبديل", [socialRevision()]);
  assert.equal(calls.length, 0);
  assert.equal(revised.copy.dek, "كوفر\nبديل");
  assert.deepEqual(revised.copy.bullets, ["#وسم", "الكوفر\nالأول!", "كوفر آخر"]);
  assert.equal(revised.copy.summary, socialCopy.summary);
  assert.equal(revised.conversation.versionCount, 2);
});

const pasted = [
  "هادا اسلوبنا",
  "عنوان النشر:",
  "زيلينسكي خارج قائمة المدعوين وصفقات تجارية.. ماذا يريد ترامب من قمة العشرين؟",
  "الكوفر:",
  "العالم في",
  "ملعب ترامب!",
  "النص:",
  "في ملعب ترامب",
  "للغولف هذه المرة..",
  "لاعبون يمثلون",
  "85% من الاقتصاد العالمي!",
  "لكن المنافسة هنا",
  "ليست رياضية..",
  "بل سياسية وتجارية!",
].join("\n");

test("a pasted newsroom post rewrites the post in its style and is offered to the team with the sample", async () => {
  const proposed = socialRevision({ memoryPropose: true, memoryInstruction: "اكتب السوشيال بسطور قصيرة، وافتح كل محور بسؤال، واختم بسؤال.", memoryRationale: "-" });
  const { revised, calls, pending } = await reviseSocial(pasted, [proposed]);
  assert.match(calls[0].input, /The editor pasted a post the newsroom published/);
  assert.equal(revised.memoryCandidate?.instruction, "اكتب السوشيال بسطور قصيرة، وافتح كل محور بسؤال، واختم بسؤال.");
  assert.equal(revised.memoryCandidate?.sample, pasted);
  assert.equal(pending.length, 1);
  assert.equal(pending[0].sample, pasted);
});

test("a pasted post gets the standing fallback rule when the model proposes none", async () => {
  const { revised } = await reviseSocial(pasted, [socialRevision()]);
  assert.match(revised.memoryCandidate?.instruction ?? "", /بأسلوب النموذج المحفوظ/);
  assert.equal(revised.memoryCandidate?.sample, pasted);
});

test("a sample the team already saved is not offered again", async () => {
  const { revised } = await reviseSocial(pasted, [socialRevision()], (workspace) => {
    workspace.createMemoryRule({ instruction: "اكتب السوشيال بسطور قصيرة وأسئلة.", rationale: "-", status: "approved", createdBy: "editor-1", sample: pasted });
  });
  assert.equal(revised.memoryCandidate, undefined);
});
