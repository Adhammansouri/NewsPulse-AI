import { looksLikeHttpUrl } from "../services/urlFetcher.js";

export type EditorInput =
  | { kind: "url"; url: string }
  | { kind: "article"; text: string }
  | { kind: "topic"; text: string };

/** Enough words to be a source on its own. */
const ARTICLE_WORDS = 60;
/** A shorter text still counts when it has real structure (paragraphs or several sentences). */
const STRUCTURED_ARTICLE_WORDS = 35;
const MIN_SENTENCE_WORDS = 3;

const ZERO_WIDTH = /[\u200B\u200C\u200D\u2060\uFEFF]/g;

/** Words in a text (Arabic or Latin), used for the article/topic decision. */
export function countWords(text: string): number {
  let count = 0;
  for (const token of text.split(/\s+/)) {
    if (/[\p{L}\p{N}]/u.test(token)) count += 1;
  }
  return count;
}

function countSentences(text: string): number {
  return text
    .split(/[.!?؟…。]+(?:\s+|$)|\n+/u)
    .filter((part) => countWords(part) >= MIN_SENTENCE_WORDS).length;
}

/** Classify what the editor pasted: one whole http(s) URL, a pasted article/long text, or a short topic/idea. */
export function classifyEditorInput(raw: string): EditorInput {
  const text = raw.trim();
  if (!text) return { kind: "topic", text };

  // URL parsing tolerates spaces in the path, so "URL + notes" must be ruled out explicitly.
  if (!/\s/.test(text) && looksLikeHttpUrl(text)) return { kind: "url", url: text };

  const words = countWords(text);
  if (words >= ARTICLE_WORDS) return { kind: "article", text };

  if (words >= STRUCTURED_ARTICLE_WORDS) {
    const lines = text.split(/\r?\n/).filter((line) => line.trim()).length;
    if (lines >= 2 || countSentences(text) >= 2) return { kind: "article", text };
  }

  return { kind: "topic", text };
}

/** Light, conservative clean-up of pasted article text before it goes to the model as evidence. */
export function cleanPastedArticle(text: string): string {
  const lines = text
    .replace(ZERO_WIDTH, "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t\u00A0]+/g, " ").trim());

  const deduped: string[] = [];
  for (const line of lines) {
    if (line && line === deduped[deduped.length - 1]) continue;
    deduped.push(line);
  }

  return deduped
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
