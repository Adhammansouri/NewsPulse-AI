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

test("a social report keeps its axes through a revision, in the same structured fields", async () => {
  const workspace = new EditorialWorkspaceStore(":memory:");
  const copy = { title: "الخطاف", dek: "الخيط", summary: "الفقرة الأولى\n\nمحور\nفقرة المحور", bullets: ["#وسم"], sources: [], language: "ar" as const, format: "social" as const };
  const initial = workspace.createConversation({ title: copy.title, format: "social", language: "ar", sourcePacket: "Article text pasted by the editor:\n\nنص", copy, createdBy: "editor-1" });
  let schemaName = "";
  let instructions = "";
  const ai = { async completeJson(options: Parameters<OpenAIClient["completeJson"]>[0]) {
    schemaName = options.schemaName;
    instructions = options.instructions;
    return options.parse({
      thread: "الخيط",
      hook: "خطاف أقوى",
      lead: "مقدمة أقصر.",
      axes: [{ heading: "التفاصيل الجديدة", body: "فقرة أولى." }, { heading: "", body: "فقرة بلا عنوان." }],
      closing: "الخطوة التالية.",
      hashtags: ["#وسم", "#وسم_ثان", "#ثالث"],
      altHooks: ["بديل أول", "بديل ثان"],
      sources: [{ name: "مصدر", url: "" }],
      language: "ar",
      note: "قصّرته",
      memoryPropose: false,
      memoryInstruction: "",
      memoryRationale: "",
    });
  } } as unknown as OpenAIClient;
  const service = new EditorialConversationService({ openai: ai, workspace });
  try {
    const revised = await service.revise(initial.id, "اختصره", "editor-1");
    assert.equal(schemaName, "social_revision");
    assert.match(instructions, /Revising a social report/);
    assert.equal(revised.copy.title, "خطاف أقوى");
    assert.equal(revised.copy.summary, "مقدمة أقصر.\n\nالتفاصيل الجديدة\nفقرة أولى.\n\nفقرة بلا عنوان.\n\nالخطوة التالية.");
    assert.deepEqual(revised.copy.bullets, ["#وسم", "#وسم_ثان", "#ثالث", "بديل أول", "بديل ثان"]);
    assert.deepEqual(revised.copy.sources, []);
    assert.equal(revised.copy.format, "social");
  } finally { workspace.close(); }
});
