import { z } from "zod";

export const newsFeedQuerySchema = z.object({
  source: z.string().trim().max(40).optional(),
  q: z.string().trim().max(120).optional(),
});

/** S14 `constraints`: at most 6 per request, each at most 300 characters. */
export const NEWS_CONSTRAINTS_MAX = 6;
export const NEWS_CONSTRAINT_MAX_LENGTH = 300;

export const newsStoryFormatSchema = z.enum(["desk", "bulletin", "facts", "context", "social", "video", "carousel"]);

export const carouselOptionsSchema = z.object({
  slides: z.number().int().min(3).max(6),
  style: z.enum(["cinematic", "frame"]),
  density: z.enum(["headline", "banner", "line"]),
  mark: z.boolean(),
});

export const newsSummarizeBodySchema = z
  .object({
    // Editors paste the full text of an article here, not just a topic or a URL.
    input: z.string().trim().max(20_000).optional(),
    itemId: z.string().trim().min(4).max(64).optional(),
    briefing: z.boolean().optional(),
    itemIds: z.array(z.string().trim().min(1).max(64)).max(8).optional(),
    format: newsStoryFormatSchema.optional(),
    language: z.enum(["ar", "en"]).optional(),
    carousel: carouselOptionsSchema.optional(),
    /** S14: the editor's standing choices for this story (a settled source conflict). */
    constraints: z.array(z.string().trim().min(1).max(NEWS_CONSTRAINT_MAX_LENGTH)).max(NEWS_CONSTRAINTS_MAX).optional(),
  })
  .refine((value) => Boolean(value.input || value.itemId || value.briefing), {
    message: "invalid-request",
  });

export const carouselRenderBodySchema = z.object({
  conversationId: z.string().uuid(),
  versionId: z.string().uuid(),
  index: z.number().int().min(0).max(5),
});

export type NewsFeedQuery = z.infer<typeof newsFeedQuerySchema>;
export type NewsSummarizeBody = z.infer<typeof newsSummarizeBodySchema>;
export type CarouselRenderBody = z.infer<typeof carouselRenderBodySchema>;
