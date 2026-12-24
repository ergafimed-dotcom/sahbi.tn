/**
 * Deterministic signal extraction: no model, no network, no timers.
 *
 * Four habits are worth learning from a turn:
 *   - the user corrects the previous answer («لا، موش هكا»، «قصدت»),
 *   - the user asks the same question again (token Jaccard >= 0.8),
 *   - a tool failed during the turn,
 *   - the user asks for a style (shorter, no emoji, Arabic script).
 *
 * Every signal carries a canonical key and a sha256 fingerprint. The excerpt
 * is scrubbed (links, emails, numbers) and bounded before it is stored; it is
 * audit material only and never reaches a lesson or the compass.
 */

import { createHash } from "node:crypto";

import type { LearningSignalDraft, LearningSignalType } from "./contracts";

const CORRECTION_PATTERN =
  /(موش\s+هكا|موش\s+هاكا|ماشي\s+هكا|موش\s+صحيح|ماشي\s+صحيح|ما\s+فهمتنيش|ما\s+فهمتش|قصدت|غلطت|غلطتني|لا\s+لا\b|ce\s+n'est\s+pas\s+ça|pas\s+comme\s+ça|c'est\s+faux|tu\s+t'es\s+trompé|mouch\s+haka|mouch\s+hakka|ma\s+fhemtnich)/iu;

const SHORT_STYLE_PATTERN =
  /(قصّر|قصرلي|قصّرلي|خليها\s+قصيرة|خليها\s+قصير|مختصر|اختصر|بلا\s+شرح|بلا\s+تفاصيل|sois\s+bref|plus\s+court)/iu;
const NO_EMOJI_PATTERN =
  /(بلا\s+ايموجي|بلا\s+إيموجي|بلا\s+ايموجيات|sans\s+emoji|no\s+emoji)/iu;
const ARABIC_STYLE_PATTERN =
  /(بالعربي|بالعربية|بالحرف\s+العربي|اكتب\s+بالعربي|en\s+arabe|écris\s+en\s+arabe|ecris\s+en\s+arabe)/iu;
const POSITIVE_PATTERN =
  /(يعطيك\s+الصحة|عاشت\s+[اإ]يدك|برافو|مريقل|باهي\s+برشا|أحسنت|احسنت|merci|bravo|parfait|super|nickel|niquel|\btop\b|صحيت|شكرا|يعيشك|تسلم|هايل|خير\s+من\s+قبل|تحسنت|3aychek|ya3tik\s+essa7a)/iu;
const NEGATIVE_PATTERN =
  /(موش\s+باهي|ماشي\s+باهي|ما\s+عجبنيش|ما\s+عجبني|موش\s+مفيد|تعبتني|ضعيف|موش\s+واضح|ماشي\s+واضح|طويل\s+برشا|c'est\s+nul|pas\s+bien|mauvais|pas\s+clair|trop\s+long|illisible|ça\s+ne\s+va\s+pas|mouch\s+bahi|ma\s+3ajbni)/iu;

/** Lowercase, strip Arabic diacritics/tatweel and punctuation. */
export function normalizeForFingerprint(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/[\u064B-\u0652\u0670\u0640]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .toLowerCase();
}

/** Stable, short sha256 used to merge the same habit seen again. */
export function fingerprintOf(parts: readonly string[]): string {
  return createHash("sha256").update(parts.join("|")).digest("hex").slice(0, 32);
}

/** Token Jaccard similarity (0 when either side is empty). */
export function tokenSimilarity(left: string, right: string): number {
  const a = new Set(normalizeForFingerprint(left).split(" ").filter(Boolean));
  const b = new Set(normalizeForFingerprint(right).split(" ").filter(Boolean));
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const token of a) if (b.has(token)) intersection += 1;
  return intersection / (a.size + b.size - intersection);
}

/** Removes links, emails and long digit runs from an audit excerpt. */
export function sanitizeExcerpt(text: string, maxChars = 200): string {
  return text
    .replace(/https?:\/\/\S+/gi, "[lien]")
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "[email]")
    .replace(/\+?\d[\d\s.-]{6,}\d/g, "[numero]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxChars);
}

export interface TurnSignalInput {
  /** Clean inbound text for this turn. */
  text: string;
  /** Previous user turn, used to detect the same question asked twice. */
  previousUserText?: string | null;
  /** Names of the tools that returned an error during this turn. */
  toolErrors?: readonly string[];
  /** Jaccard threshold for a repeat (default 0.8). */
  repeatThreshold?: number;
}

/**
 * Detects every applicable signal for one turn. Deterministic order: the
 * output is stable for a given input (tests and dedupe rely on it).
 */
export function detectTurnSignals(input: TurnSignalInput): LearningSignalDraft[] {
  const text = input.text?.trim() ?? "";
  const drafts: LearningSignalDraft[] = [];
  if (text.length === 0) return drafts;

  const excerpt = sanitizeExcerpt(text);
  const push = (
    type: LearningSignalType,
    key: string,
    payload: Record<string, unknown>,
    fingerprintKey: string,
  ): void => {
    drafts.push({
      type,
      key,
      fingerprint: fingerprintOf([type, fingerprintKey]),
      ...(excerpt ? { excerpt } : {}),
      payload: { ...payload, lesson_key: payload.lesson_key ?? key },
    });
  };

  if (CORRECTION_PATTERN.test(text)) {
    push("correction", "correction", { lesson_key: "correction" }, "correction");
  }

  const previous = input.previousUserText?.trim() ?? "";
  if (previous.length > 0) {
    const similarity = tokenSimilarity(previous, text);
    if (similarity >= (input.repeatThreshold ?? 0.8)) {
      push(
        "repeat_question",
        "repeat_question",
        { lesson_key: "repeat_question", similarity: Number(similarity.toFixed(2)) },
        `repeat_question:${normalizeForFingerprint(text)}`,
      );
    }
  }

  const seenTools = new Set<string>();
  for (const tool of input.toolErrors ?? []) {
    const name = tool.trim();
    if (!name || seenTools.has(name)) continue;
    seenTools.add(name);
    push("tool_error", `tool:${name}`, { lesson_key: "tool_error", tool: name }, `tool:${name}`);
  }

  if (SHORT_STYLE_PATTERN.test(text)) {
    push(
      "style_preference",
      "style:short",
      { lesson_key: "style:short", style: "short" },
      "style:short",
    );
  }
  if (NO_EMOJI_PATTERN.test(text)) {
    push(
      "style_preference",
      "style:no_emoji",
      { lesson_key: "style:no_emoji", style: "no_emoji" },
      "style:no_emoji",
    );
  }
  if (ARABIC_STYLE_PATTERN.test(text)) {
    push(
      "style_preference",
      "style:arabic",
      { lesson_key: "style:arabic", style: "arabic" },
      "style:arabic",
    );
  }

  if (POSITIVE_PATTERN.test(text)) {
    push("positive", "positive", { lesson_key: null }, `positive:${normalizeForFingerprint(text)}`);
  }

  if (NEGATIVE_PATTERN.test(text)) {
    push("negative", "negative", { lesson_key: "negative" }, "negative");
  }

  return drafts;
}
