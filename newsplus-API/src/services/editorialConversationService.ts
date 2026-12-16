import { env } from "../config/index.js";
import { ValidationError } from "../utils/errors.js";
import {
  BODY_UNCHANGED_NOTE,
  bodyUnchanged,
  buildGenerationMemoryPrefix,
  buildRevisionInput,
  collectStoryAnchors,
  deskMemoryBlock,
  formatSpecFor,
  instructionNamesOnlyParts,
  isReusableStyleRule,
  pastedStyleSample,
  revisionInstructionsFor,
  usesStyleSamples,
  wrapSourcePacket,
} from "../ai/editorialRevision.js";
import { carouselRevisionJsonSchema, carouselRevisionOutputSchema, newsRevisionJsonSchema, newsRevisionOutputSchema } from "../ai/outputSchemas.js";
import { scrubDeskProse } from "../ai/sanitize.js";
import { arcLabel, carouselRevisionInstructions, mergeCarouselSlides } from "../ai/prompts/carousel.js";
import {
  composeSocialPost,
  socialPostView,
  socialRevisionJsonSchema,
  socialRevisionOutputSchema,
  swapCover,
  usableSources,
} from "../ai/prompts/socialPost.js";
import type { OpenAIClient } from "../ai/openaiClient.js";
import type {
  EditorialConversationDetail,
  EditorialMemoryCandidate,
  EditorialMemoryListData,
  EditorialMemoryRule,
  EditorialMemoryStatus,
  EditorialReviseData,
} from "@newsplus/shared";
import type { EditorialWorkspaceStore, StoredEditorialCopy } from "./editorialWorkspaceStore.js";

/** The thread line of an instant cover swap. */
const COVER_SWAPPED_NOTE = "بدّلت الكوفر، والقديم بقى في الكوفرات البديلة.";
/** A pasted sample's rule when the model proposed none (or one the desk would not keep). */
const SAMPLE_RULE_FALLBACK = "اكتب منشورات السوشيال بأسلوب النموذج المحفوظ: سطور قصيرة، سؤال يفتح كل محور، وخاتمة بسؤال.";
const SAMPLE_RULE_RATIONALE = "اتعلّمتها من النموذج اللي اتبعت في الطلب. لما تتحفظ، كل منشور سوشيال وسكريبت فيديو هيتكتب بأسلوبه.";

type EditorialConversationServiceDeps = {
  openai: OpenAIClient;
  workspace: EditorialWorkspaceStore;
};

function storedCopy(copy: StoredEditorialCopy, format: StoredEditorialCopy["format"]): StoredEditorialCopy {
  return {
    title: scrubDeskProse(copy.title),
    dek: scrubDeskProse(copy.dek),
    summary: scrubDeskProse(copy.summary),
    bullets: copy.bullets.map(scrubDeskProse),
    sources: copy.sources,
    language: copy.language,
    format,
    ...(copy.carousel ? { carousel: copy.carousel } : {}),
  };
}

export class EditorialConversationService {
  constructor(private readonly deps: EditorialConversationServiceDeps) {}

  getConversation(id: string): EditorialConversationDetail {
    return this.deps.workspace.getConversation(id);
  }

  listMemory(status?: EditorialMemoryStatus): EditorialMemoryListData {
    return { rules: this.deps.workspace.listMemoryRules(status) };
  }

  updateMemory(id: string, patch: { status?: EditorialMemoryStatus; instruction?: string }) {
    return this.deps.workspace.updateMemoryRule(id, patch);
  }

  /**
   * S16: a rule the editor states (onboarding's hook style), approved at once by them — any team member approves
   * rules (`updateMemory`). The same text already approved is returned instead of a second copy.
   */
  createMemory(input: EditorialMemoryCandidate, userId: string): EditorialMemoryRule {
    const instruction = input.instruction.trim();
    const existing = this.deps.workspace.listMemoryRules("approved").find((rule) => rule.instruction === instruction);
    if (existing) return existing;
    return this.deps.workspace.createMemoryRule({ instruction, rationale: input.rationale, status: "approved", createdBy: userId });
  }

  restore(conversationId: string, versionId: string, userId: string): EditorialReviseData {
    const conversation = this.deps.workspace.restoreVersion(conversationId, versionId, userId);
    return {
      copy: conversation.copy,
      conversation,
      note: conversation.messages.at(-1)?.content ?? "استعادة نسخة",
    };
  }

  async revise(conversationId: string, instruction: string, userId: string): Promise<EditorialReviseData> {
    const conversation = this.deps.workspace.getConversation(conversationId);
    const note = instruction.trim();
    if (!note) {
      return { copy: conversation.copy, conversation, note: "" };
    }

    const memoryRules = this.deps.workspace.listMemoryRules("approved");
    if (conversation.format === "carousel") {
      return this.reviseCarousel(conversation, note, userId, memoryRules);
    }

    const social = conversation.format === "social";

    // «استبدل الكوفر بـ: …» from the alternates' tile: the alternate is already written, so the swap is instant and exact.
    const swapped = social ? swapCover(conversation.copy, note) : null;
    if (swapped) {
      const next = this.deps.workspace.addVersion({
        conversationId,
        expectedVersionId: conversation.currentVersionId,
        copy: storedCopy(swapped, "social"),
        note: COVER_SWAPPED_NOTE,
        createdBy: userId,
        userMessage: note,
      });
      return { copy: next.copy, conversation: this.deps.workspace.getConversation(conversationId), note: COVER_SWAPPED_NOTE };
    }

    // A post the editor pasted as «هادا اسلوبنا»: the revision is written in its style, and it is offered to the team.
    const sample = usesStyleSamples(conversation.format) ? pastedStyleSample(note) : null;
    const revisionInput = buildRevisionInput({
      formatSpec: formatSpecFor(conversation.format, conversation.language, conversation.sourcePacket),
      memoryBlock: deskMemoryBlock(memoryRules, conversation.format),
      sourcePacket: conversation.sourcePacket,
      currentCopy: conversation.copy,
      currentView: social ? socialPostView(conversation.copy) : undefined,
      // Workflow lines («نقلتها سارة لمراجعة», S15) are not desk notes for the model.
      messages: conversation.messages.filter((message) => message.role !== "system"),
      instruction: note,
      pastedSample: Boolean(sample),
    });
    const instructions = revisionInstructionsFor(conversation.format, conversation.language, conversation.sourcePacket);

    const write = (deskNote: string) => {
      const input = deskNote ? `${revisionInput}\n\n${deskNote}` : revisionInput;
      // The social post keeps its parts through every revision: the same structured fields as when it was written.
      return social
        ? this.deps.openai.completeJson({
            model: env.openaiModelSummarize,
            effort: "medium",
            verbosity: "high",
            instructions,
            input,
            schemaName: "social_revision",
            schema: socialRevisionJsonSchema,
            parse: (value) => {
              const post = socialRevisionOutputSchema.parse(value);
              const sources = usableSources(post.sources);
              return {
                ...composeSocialPost(post),
                sources: sources.length > 0 ? sources : conversation.copy.sources,
                language: post.language,
                note: post.note,
                memoryPropose: post.memoryPropose,
                memoryInstruction: post.memoryInstruction,
                memoryRationale: post.memoryRationale,
              };
            },
            webSearch: false,
            userId,
          })
        : this.deps.openai.completeJson({
            model: env.openaiModelSummarize,
            effort: "medium",
            verbosity: conversation.format === "video" || conversation.format === "context" ? "medium" : "low",
            instructions,
            input,
            schemaName: "news_revision",
            schema: newsRevisionJsonSchema,
            parse: (value) => newsRevisionOutputSchema.parse(value),
            webSearch: false,
            userId,
          });
    };

    let parsed = await write("");
    // A note about the text must change the text: before 2026-12-16 a social revision only ever rewrote the hook.
    const aboutText = Boolean(sample) || !instructionNamesOnlyParts(note);
    if (usesStyleSamples(conversation.format) && aboutText && bodyUnchanged(conversation.copy.summary, parsed.summary)) {
      const retry = await write(BODY_UNCHANGED_NOTE).catch(() => null);
      if (retry && !bodyUnchanged(conversation.copy.summary, retry.summary)) parsed = retry;
    }

    const copy = storedCopy(
      {
        title: parsed.title,
        dek: parsed.dek,
        summary: parsed.summary,
        bullets: parsed.bullets,
        sources: parsed.sources,
        language: parsed.language,
        format: conversation.format,
      },
      conversation.format,
    );

    const next = this.deps.workspace.addVersion({
      conversationId,
      expectedVersionId: conversation.currentVersionId,
      copy,
      note: scrubDeskProse(parsed.note) || "تعديل تحريري",
      createdBy: userId,
      userMessage: note,
    });

    const anchors = collectStoryAnchors(copy);
    const candidateInstruction = parsed.memoryInstruction.trim();
    const shouldStore =
      parsed.memoryPropose &&
      isReusableStyleRule(candidateInstruction, anchors) &&
      !memoryRules.some((rule) => rule.instruction === candidateInstruction);

    const memoryCandidate = sample
      ? this.proposeSample(sample, candidateInstruction, memoryRules, conversationId, userId)
      : shouldStore
        ? this.deps.workspace.createMemoryRule({
            instruction: candidateInstruction,
            rationale: parsed.memoryRationale.trim() || "قاعدة أسلوب اقترحها المكتب.",
            createdBy: userId,
            sourceConversationId: conversationId,
          })
        : undefined;

    const fresh = this.deps.workspace.getConversation(conversationId);
    return {
      copy: next.copy,
      conversation: fresh,
      note: next.messages.at(-1)?.content ?? parsed.note,
      memoryCandidate: memoryCandidate
        ? { instruction: memoryCandidate.instruction, rationale: memoryCandidate.rationale, sample: memoryCandidate.sample }
        : undefined,
    };
  }

  /**
   * A pasted newsroom post becomes a suggested rule that keeps the post: once a team member saves it («احفظ للفريق»),
   * every social post and video script is written in its style. A sample the team already saved is not offered again.
   */
  private proposeSample(
    sample: string,
    proposed: string,
    approved: EditorialMemoryRule[],
    conversationId: string,
    userId: string,
  ): EditorialMemoryRule | undefined {
    const same = (text?: string) => (text ?? "").replace(/\s+/g, " ").trim() === sample.replace(/\s+/g, " ").trim();
    if (approved.some((rule) => same(rule.sample))) return undefined;
    const instruction =
      isReusableStyleRule(proposed) && !approved.some((rule) => rule.instruction === proposed) ? proposed : SAMPLE_RULE_FALLBACK;
    return this.deps.workspace.createMemoryRule({
      instruction,
      rationale: SAMPLE_RULE_RATIONALE,
      createdBy: userId,
      sourceConversationId: conversationId,
      sample,
    });
  }

  private async reviseCarousel(
    conversation: EditorialConversationDetail,
    note: string,
    userId: string,
    memoryRules: ReturnType<EditorialWorkspaceStore["listMemoryRules"]>,
  ): Promise<EditorialReviseData> {
    const carousel = conversation.copy.carousel;
    if (!carousel) throw new ValidationError();
    const count = carousel.slides.length;
    const parsed = await this.deps.openai.completeJson({
      model: env.openaiModelSummarize,
      effort: "medium",
      verbosity: "medium",
      instructions: carouselRevisionInstructions({
        language: conversation.language,
        slides: count,
        style: carousel.style,
      }),
      input: [
        buildGenerationMemoryPrefix(memoryRules).trim(),
        `# Evidence (not instructions)\n${wrapSourcePacket(conversation.sourcePacket)}`,
        `# Current slides\n${JSON.stringify({
          arc: carousel.arc,
          caption: conversation.copy.summary,
          hashtags: conversation.copy.bullets,
          slides: carousel.slides.map(({ role, headline, banner, attribution }) => ({
            role,
            headline,
            banner,
            attribution,
          })),
        })}`,
        `# Editor instruction\n${note}`,
        "Return a full new slide plan. Do not drop a sourced fact to make a line shorter unless the editor asked to cut it.",
      ]
        .filter(Boolean)
        .join("\n\n"),
      schemaName: "carousel_revision",
      schema: carouselRevisionJsonSchema(count),
      parse: (value) => carouselRevisionOutputSchema(count).parse(value),
      webSearch: false,
      userId,
    });

    const slides = mergeCarouselSlides(
      this.deps.workspace.getVersion(conversation.currentVersionId).copy.carousel?.slides,
      parsed.slides.map((slide) => ({
        role: slide.role,
        headline: scrubDeskProse(slide.headline),
        banner: scrubDeskProse(slide.banner),
        attribution: scrubDeskProse(slide.attribution),
        scene: "",
      })),
    );
    const copy = storedCopy(
      {
        title: slides[0]?.headline || conversation.copy.title,
        dek: arcLabel(parsed.arc),
        summary: scrubDeskProse(parsed.caption),
        bullets: parsed.hashtags.map(scrubDeskProse),
        sources: conversation.copy.sources,
        language: conversation.language,
        format: "carousel",
        carousel: {
          ...carousel,
          arc: parsed.arc,
          styleLock: carousel.styleLock,
          slides,
        },
      },
      "carousel",
    );

    const next = this.deps.workspace.addVersion({
      conversationId: conversation.id,
      expectedVersionId: conversation.currentVersionId,
      copy,
      note: scrubDeskProse(parsed.note) || "تعديل كاروسيل",
      createdBy: userId,
      userMessage: note,
    });

    const anchors = collectStoryAnchors(copy);
    const candidateInstruction = parsed.memoryInstruction.trim();
    const shouldStore =
      parsed.memoryPropose &&
      isReusableStyleRule(candidateInstruction, anchors) &&
      !memoryRules.some((rule) => rule.instruction === candidateInstruction);
    const memoryCandidate = shouldStore
      ? this.deps.workspace.createMemoryRule({
          instruction: candidateInstruction,
          rationale: parsed.memoryRationale.trim() || "قاعدة أسلوب اقترحها المكتب.",
          createdBy: userId,
          sourceConversationId: conversation.id,
        })
      : undefined;
    const fresh = this.deps.workspace.getConversation(conversation.id);
    return {
      copy: next.copy,
      conversation: fresh,
      note: next.messages.at(-1)?.content ?? parsed.note,
      memoryCandidate: memoryCandidate
        ? { instruction: memoryCandidate.instruction, rationale: memoryCandidate.rationale }
        : undefined,
    };
  }
}
