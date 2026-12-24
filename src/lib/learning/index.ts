/**
 * Self-learning public surface. Import from here, not from the inner files:
 * the pipeline and the storage shape are allowed to evolve.
 */

export { captureTurnSignals, type CaptureOptions, type TurnLearningInput } from "./capture";
export { activeCompass, resetCompassCache, type CompassOptions } from "./compass-cache";
export { buildCompass, compassChecksum, type BuiltCompass } from "./compactor";
export {
  COMPASS_MAX_CHARS,
  LEARNING_SIGNAL_TYPES,
  LESSON_CATEGORIES,
  MIN_LESSON_EVIDENCE,
  type CompassRecord,
  type ConversationTurn,
  type DistilledLesson,
  type LearningRunsDue,
  type LearningSignalDraft,
  type LearningSignalRow,
  type LearningSignalType,
  type LessonCategory,
  type StoredLesson,
} from "./contracts";
export {
  buildCritiqueTranscript,
  buildCritiqueUserMessage,
  cleanLessonText,
  CRITIQUE_MAX_LESSONS,
  CRITIQUE_SYSTEM_PROMPT,
  critiqueRecentConversations,
  normalizeCritiqueSignature,
  parseCritiqueResponse,
  type CritiqueOptions,
  type LearningCritic,
  type LearningCritiqueInput,
} from "./critique";
export { confidenceFor, distillSignals, LESSON_RULES, ruleForSignal } from "./distill";
export { learningEnabled, learningCompassTtlSeconds, learningMaxSignals } from "./enabled";
export { detectTurnSignals, fingerprintOf, tokenSimilarity } from "./extract";
export {
  compareLessons,
  MAX_ACTIVE_PER_CATEGORY,
  RETIRE_AFTER_DAYS,
  RETIRE_CONFIDENCE,
  selectActiveLessons,
  type MergeResult,
} from "./merge";
export {
  runDailyPass,
  runLearningTick,
  runWeeklyPass,
  type DailyPassOptions,
  type DailyPassSummary,
  type LearningTickOptions,
  type LearningTickResult,
  type WeeklyPassSummary,
} from "./pipeline";
export {
  asMessageUuid,
  createSupabaseLearningStore,
  type AddSignalMeta,
  type LearningStore,
  type WriteCompassInput,
} from "./store";
