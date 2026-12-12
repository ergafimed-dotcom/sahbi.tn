/**
 * Short follow-up handling.
 *
 * On WhatsApp people answer with two words: «بدلو»، «كمّل»، «ترجملي».
 * Alone, those words are ambiguous for the model because the short-term
 * window may start with an unrelated message. We prepend a tiny, explicit
 * pointer to the last user topic instead of guessing silently.
 */

import type { GeminiTurn } from "@/lib/contracts/gemini";

/** Imperative shortcuts that almost always refer to the previous exchange. */
const FOLLOW_UP =
  /^\s*(?:كمّل|كمل|زيد|زيدلي|بدلو|بدّلو|بدله|بدّله|بدلها|بدّلها|ترجملي|ترجم|لخّص|لخص|عاود|نفسو|نفسها|عاودها|وضّح|قصّر|فسّر|فسر|continue|keep going|same|translate|summarize|redo)(?=\s|$|[.!،؟])/i;

export function isFollowUp(text: string): boolean {
  return FOLLOW_UP.test(text);
}

function lastUserTopic(history: readonly GeminiTurn[], maxChars: number): string | null {
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const turn = history[index];
    if (!turn || turn.role !== "user") continue;
    const text = turn.text.trim();
    if (text.length === 0) continue;
    return text.slice(0, maxChars);
  }
  return null;
}

/**
 * Returns the text sent as the current user turn. For a short follow-up it
 * carries an explicit reference to the previous topic; otherwise it is
 * returned unchanged.
 */
export function buildUserTurn(
  text: string,
  history: readonly GeminiTurn[],
  maxTopicChars = 220,
): string {
  if (!isFollowUp(text)) return text;
  const topic = lastUserTopic(history, maxTopicChars);
  if (!topic) return text;
  return `[إشارة متابعة: آخر طلب للمستخدم كان: «${topic}». كمّل عليه بلا ما تبدا من الصفر.]\n${text}`;
}
