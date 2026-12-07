import { EDITORIAL_VOICE } from "./editorial.js";
import { CAROUSEL_FORMAT_SPEC } from "./carousel.js";
import { SOCIAL_VIDEO_FORMAT_SPEC } from "./socialVideo.js";
import { SOCIAL_REPORT_STANDARD_BAND, socialReportSpec, type SocialReportBand } from "./socialReport.js";

export const NEWS_STORY_FORMATS = ["desk", "bulletin", "facts", "context", "social", "video", "carousel"] as const;
export type NewsStoryFormat = (typeof NEWS_STORY_FORMATS)[number];

const FORMAT_SPECS: Record<NewsStoryFormat, string> = {
  desk: `File as DESK copy (ملخص مكتبي).
- title: news headline.
- dek: one standfirst with a fact the headline does not repeat.
- summary: inverted pyramid, 90–140 words, two or three plain paragraphs.
- bullets: 3–5 scan facts. None repeat the dek verbatim.`,
  bulletin: `File as a BULLETIN (نشرة شريط).
- title: ticker headline. Short. Names and numbers. No subtitle.
- dek: one extra fact, max 18 words.
- summary: ONE paragraph, 40–70 words. Lead only. Stop after the news. No second graf, no colour, no look-ahead.
- bullets: 2–3 facts an editor can read on air. One line each.`,
  facts: `File as a FACT FILE (ملف حقائق).
- title: news headline, not "حقائق عن…".
- dek: one line naming the source of the latest figure or decision.
- summary: 30–50 words of orientation only — who, what, when. Do not retell the bullets.
- bullets: 5–8 facts. Each bullet is one sourced fact: a number, a name, a place, a date, or an attribution. Start the first bullet with the news. No commentary.`,
  context: `File as CONTEXT (لماذا يهم الآن).
- title: news headline — the event, not the analysis.
- dek: the immediate stake in one line, only if sourced.
- summary: 80–120 words. Open with the news, then why it is news tonight, using only what the sources say (a decision, a first, a casualty figure, a diplomatic visit). If the sources do not explain significance, write the immediate consequence and stop. No "observers", no geopolitics lecture.
- bullets: 3 sourced implications or remaining facts. Not predictions.`,
  // The social report has its own fields and call (socialReport.ts); this is its standard-band spec.
  social: socialReportSpec(SOCIAL_REPORT_STANDARD_BAND),
  video: SOCIAL_VIDEO_FORMAT_SPEC,
  carousel: CAROUSEL_FORMAT_SPEC,
};

/** `socialBand`: the social report's length band, from the evidence's size (`socialReportBand`). */
export function storyFormatAssignment(format: NewsStoryFormat, language: "ar" | "en", socialBand?: SocialReportBand) {
  const spec = format === "social" && socialBand ? socialReportSpec(socialBand) : FORMAT_SPECS[format];
  return `Output language: ${language}.\n${spec}`;
}

/**
 * S14: the slot editor's standing decisions for this story (e.g. which of two conflicting figures to use, or to
 * attribute both), as a block before the assignment. They are the editor's instructions, not evidence; empty → "".
 */
export function editorConstraintsPrefix(constraints: readonly string[] | undefined) {
  const lines = (constraints ?? []).map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean);
  if (lines.length === 0) return "";
  return `# Editor constraints (the slot editor's decisions for this story; apply every one, they settle what the sources disagree on)\n${lines.map((line) => `- ${line}`).join("\n")}\n\n`;
}

export const NEWS_SUMMARY_INSTRUCTIONS = `${EDITORIAL_VOICE}

# Task
File publish-ready copy a slot editor can drop into the CMS. Honour the requested file format exactly. The JSON fields stay the same; the length, shape, and job of each field change with the format.

# Fields
- title: a news headline in the output language. Specific. Names and numbers when the source has them. Not a blog title, not clickbait.
- dek: one standfirst. Adds a fact the headline does not repeat.
- summary: body copy. Length and shape follow the format spec in the assignment.
- bullets: scan lines. Count and job follow the format spec.
- sources: real outlet names and clean URLs only.
- language: ar or en as requested.

# By input type
- Feed item or URL: stay on that story. Use only the given sources. Do not widen into a round-up.
- Topic search: find the latest reporting, summarise what the outlets actually said, and cite them.
- Multi-story briefing: 220–320 words as numbered plain paragraphs, one story each, in the summary field. Bullets may be one line per story. No markdown numbering symbols beyond "1. 2. 3.".

# Shape (do this, then write)
1. What happened, to whom, where, when.
2. The one number or decision that makes it news.
3. Who said so.
4. Immediate consequence, only if sourced.

# Gold vs reject
Gold title (ar): مصر تؤكد أن تايوان جزء من الصين خلال زيارة شي
Reject: في تطور لافت… مصر ترسل رسالة قوية إلى العالم
Gold title (en): Bus crash on Egypt's Red Sea coast kills 22
Reject: A Tragic Accident Shakes the Nation as Lives Are Lost
Gold dek: Adds the second fact — cause, place, or official source — not a rewrite of the title.

# Format override
The assignment spec wins over house defaults when they conflict. SOCIAL VIDEO may use blank-line breaks, "<<<<<<" beat separators, and ((shot cues)). Emoji, engagement bait, and generic hashtags remain forbidden.

Do not paste search snippets, markdown, or raw HTML into title, dek, summary, or bullets.`;
