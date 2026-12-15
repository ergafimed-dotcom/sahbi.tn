/**
 * The compactor: turns active lessons into the one compact block that is
 * injected into the system prompt.
 *
 * Hard rules:
 *   - at most `LESSONS_PER_CATEGORY` lessons per category, strongest first,
 *   - fixed category order, so the same lessons always produce the same text,
 *   - never more than `COMPASS_MAX_CHARS` (2000 ≈ 500 tokens),
 *   - a checksum identifies the exact block, so an unchanged run is visible.
 */

import { createHash } from "node:crypto";

import {
  COMPASS_MAX_CHARS,
  LESSON_CATEGORIES,
  type LessonCategory,
  type StoredLesson,
} from "./contracts";
import { compareLessons } from "./merge";

export const LESSONS_PER_CATEGORY = 4;

const HEADINGS: Record<LessonCategory, string> = {
  dialect: "اللهجة",
  tone: "النبرة",
  reasoning: "التفكير",
  coding: "البرمجة",
  tool_usage: "الأدوات",
};

export interface BuiltCompass {
  text: string;
  lessonsUsed: number;
  checksum: string;
}

/** sha256 prefix of the exact block (stable label, never a secret). */
export function compassChecksum(compass: string): string {
  return createHash("sha256").update(compass).digest("hex").slice(0, 16);
}

/**
 * Builds the block. A category that would overflow the budget is skipped as a
 * whole instead of being cut mid-sentence; later (smaller) categories may
 * still fit.
 */
export function buildCompass(
  lessons: readonly StoredLesson[],
  maxChars: number = COMPASS_MAX_CHARS,
): BuiltCompass {
  const active = lessons
    .filter((lesson) => lesson.status === "active")
    .sort(compareLessons);

  const blocks: string[] = [];
  let lessonsUsed = 0;
  let used = 0;

  for (const category of LESSON_CATEGORIES) {
    const picks = active
      .filter((lesson) => lesson.category === category)
      .slice(0, LESSONS_PER_CATEGORY);
    if (picks.length === 0) continue;

    const block = [`${HEADINGS[category]}:`, ...picks.map((lesson) => `- ${lesson.lesson}`)].join(
      "\n",
    );
    const separator = blocks.length > 0 ? 2 : 0;
    if (used + separator + block.length > maxChars) continue;

    blocks.push(block);
    used += separator + block.length;
    lessonsUsed += picks.length;
  }

  const text = blocks.join("\n\n");
  return { text, lessonsUsed, checksum: compassChecksum(text) };
}
