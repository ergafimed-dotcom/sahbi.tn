/**
 * Daily distillation, deterministic and LLM-free in V1.
 *
 * Only repeated habits become lessons (`MIN_LESSON_EVIDENCE`), and a lesson is
 * always a canonical sentence from the catalog below — never raw user text.
 * That keeps the compass safe to inject and makes every run reproducible.
 */

import {
  MIN_LESSON_EVIDENCE,
  type DistilledLesson,
  type LearningSignalRow,
  type LessonCategory,
} from "./contracts";

interface LessonRule {
  category: LessonCategory;
  lesson: string;
  signature: string;
}

/**
 * The canonical lesson catalog. Keys match `payload.lesson_key` written by
 * `extract.ts`; adding a rule is the only way a new sentence can reach the
 * compass.
 */
export const LESSON_RULES: Readonly<Record<string, LessonRule>> = {
  correction: {
    category: "reasoning",
    signature: "review-before-send",
    lesson:
      "راجع الجواب قبل الإرسال: إذا المستخدم يصحّح بانتظام، تأكّد من فهم الطلب وابدأ بالخلاصة قبل التفاصيل.",
  },
  repeat_question: {
    category: "tone",
    signature: "lead-with-the-answer",
    lesson:
      "إذا تعاود السؤال، الجواب السابق ما كانش واضح: ابدأ بالخلاصة المباشرة في سطر واحد، بعدها التفاصيل.",
  },
  negative: {
    category: "tone",
    signature: "apologize-and-rephrase",
    lesson:
      "إذا المستخدم ما عجبوش الجواب، اعتذر باختصار وأعد الصياغة بجملة أوضح بلا ما تجادل.",
  },
  tool_error: {
    category: "tool_usage",
    signature: "own-tool-failures",
    lesson:
      "إذا فشلت أداة، قول الفشل بصراحة واقترح بديلاً أو إعادة محاولة، بلا ما تعاود نفس النداء الفاشل.",
  },
  "style:short": {
    category: "tone",
    signature: "short-by-default",
    lesson: "خلّي الردود قصيرة افتراضياً (2-3 جمل) كي المستخدم يطلب الاختصار بانتظام.",
  },
  "style:no_emoji": {
    category: "tone",
    signature: "no-emoji-when-asked",
    lesson: "بلا إيموجي كي المستخدم يطلب ذلك.",
  },
  "style:arabic": {
    category: "dialect",
    signature: "arabic-script-when-asked",
    lesson: "رد بالحرف العربي كي المستخدم يطلب العربية أو الحرف العربي.",
  },
};

/** The rule a signal maps to, or null when the signal is not actionable. */
export function ruleForSignal(signal: LearningSignalRow): LessonRule | null {
  const key = signal.payload.lesson_key;
  if (typeof key !== "string" || key.length === 0) return null;
  return LESSON_RULES[key] ?? null;
}

/** Repeated evidence raises confidence, capped below certainty. */
export function confidenceFor(evidence: number): number {
  return Math.min(0.95, Math.round((0.45 + 0.1 * evidence) * 100) / 100);
}

/**
 * Groups the window's signals by canonical signature, sums their repeat
 * weights and keeps only habits that happened at least `minEvidence` times.
 * Sorted by signature so the output is stable.
 */
export function distillSignals(
  signals: readonly LearningSignalRow[],
  minEvidence: number = MIN_LESSON_EVIDENCE,
): DistilledLesson[] {
  const groups = new Map<string, { rule: LessonRule; evidence: number }>();

  for (const signal of signals) {
    const rule = ruleForSignal(signal);
    if (!rule) continue;
    const rawRepeat = Number(signal.payload.repeat ?? 1);
    const repeat = Number.isFinite(rawRepeat) && rawRepeat > 0 ? Math.floor(rawRepeat) : 1;
    const current = groups.get(rule.signature);
    if (current) current.evidence += repeat;
    else groups.set(rule.signature, { rule, evidence: repeat });
  }

  return [...groups.values()]
    .filter((group) => group.evidence >= minEvidence)
    .map((group) => ({
      category: group.rule.category,
      lesson: group.rule.lesson,
      signature: group.rule.signature,
      evidence: group.evidence,
      confidence: confidenceFor(group.evidence),
    }))
    .sort((a, b) => a.signature.localeCompare(b.signature));
}
