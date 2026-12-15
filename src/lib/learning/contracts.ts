/**
 * Self-learning contracts (migration 0031).
 *
 * The loop is deterministic and additive:
 *   turn -> signals (cheap, async) -> daily distillation -> lessons
 *   -> weekly merge/retirement -> compact compass -> system prompt.
 *
 * Nothing here talks to a model: V1 distils with fixed, canonical rules, so
 * the compass can never be poisoned by raw user text. Embeddings stay optional
 * (`LEARNING_EMBED_MODEL`), and Jaccard is the V1 similarity.
 */

export const LEARNING_SIGNAL_TYPES = [
  "correction",
  "repeat_question",
  "tool_error",
  "style_preference",
  "positive",
  "negative",
] as const;
export type LearningSignalType = (typeof LEARNING_SIGNAL_TYPES)[number];

export const LESSON_CATEGORIES = ["dialect", "tone", "reasoning", "coding", "tool_usage"] as const;
export type LessonCategory = (typeof LESSON_CATEGORIES)[number];

/** Hard cap enforced by the migration and by the compactor (≈500 tokens). */
export const COMPASS_MAX_CHARS = 2000;

/** A pattern must repeat at least this many times before it becomes a lesson. */
export const MIN_LESSON_EVIDENCE = 3;

/** One observation, ready to be stored (no user id: it is passed separately). */
export interface LearningSignalDraft {
  type: LearningSignalType;
  /** Canonical grouping key (`correction`, `style:short`, `tool:<name>`...). */
  key: string;
  /** sha256 of the canonical key, stable across paraphrases. */
  fingerprint: string;
  /** Scrubbed, bounded copy of the user text (never used in a lesson). */
  excerpt?: string;
  payload: Record<string, unknown>;
}

/** A stored signal, as read back from Supabase. */
export interface LearningSignalRow {
  id: string;
  userId: string;
  type: LearningSignalType;
  payload: Record<string, unknown>;
  createdAt: string;
  processedAt: string | null;
}

/** A canonical rule produced by the daily pass. */
export interface DistilledLesson {
  category: LessonCategory;
  lesson: string;
  /** Unique canonical key (`review-before-send`...). */
  signature: string;
  /** 0..1, raised by evidence and never lowered by a later pass. */
  confidence: number;
  evidence: number;
}

/** A lesson as stored, with its row identity and lifecycle. */
export interface StoredLesson extends DistilledLesson {
  id: string;
  status: "active" | "retired";
  lastSeenAt: string;
}

/** The single compass row. */
export interface CompassRecord {
  compass: string;
  version: number;
  lessonsUsed: number;
  checksum: string | null;
  lastDailyRunAt: string | null;
  lastWeeklyRunAt: string | null;
}

export interface LearningRunsDue {
  dailyDue: boolean;
  weeklyDue: boolean;
  lastDailyRunAt: string | null;
  lastWeeklyRunAt: string | null;
}
