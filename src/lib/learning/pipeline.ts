/**
 * The learning tick, called by the durable-jobs cron (`/api/jobs/run`).
 *
 * Two cycles, both idempotent and bounded:
 *   - daily: read recent unprocessed signals (7-day catch-up window), distil
 *     repeated habits, run the self-critique over the last day of real
 *     conversations, upsert the validated lessons, rebuild the compass and
 *     mark the signals processed;
 *   - weekly: merge near-duplicates, retire weak/stale lessons and rebuild the
 *     compass.
 *
 * A failed compass write leaves the signals unprocessed so the next tick
 * retries them. A failed critique is reported in the summary but never blocks
 * the deterministic pass.
 */

import { buildCompass } from "./compactor";
import { critiqueRecentConversations, type LearningCritic } from "./critique";
import { distillSignals } from "./distill";
import { learningEnabled, learningMaxSignals } from "./enabled";
import { selectActiveLessons } from "./merge";
import { createSupabaseLearningStore, type LearningStore } from "./store";

export interface DailyPassSummary {
  signals: number;
  lessons: number;
  compassChars: number;
  /** Conversation turns read for the daily self-critique. */
  critiqueTurns?: number;
  /** Validated lessons added by the daily self-critique. */
  critiqueLessons?: number;
  /** Bounded reason when the critique failed (the deterministic pass still ran). */
  critiqueError?: string;
}

export interface DailyPassOptions {
  /** Injectable critic; `null` disables the LLM critique. */
  critic?: LearningCritic | null;
  /** Window of recent messages reviewed by the critique (default 36 h). */
  critiqueWindowHours?: number;
  /** Maximum conversation turns passed to the critique (default 120). */
  maxConversationTurns?: number;
}

export interface WeeklyPassSummary {
  activeLessons: number;
  retired: number;
  compassChars: number;
}

export interface LearningTickOptions {
  now?: Date;
  store?: LearningStore;
  enabled?: boolean;
  maxSignals?: number;
  /** Window read by the daily pass (tests use a shorter one); wide enough to
   * catch signals missed by a failed tick. */
  dailyWindowHours?: number;
  /** Bypass the due checks (ops/testing: `/api/jobs/run?learning=force`). */
  force?: boolean;
  critic?: LearningCritic | null;
  critiqueWindowHours?: number;
  maxConversationTurns?: number;
}

export interface LearningTickResult {
  skipped?: "disabled" | "not_due";
  daily?: DailyPassSummary;
  weekly?: WeeklyPassSummary;
}

/** Daily pass: signals -> lessons + self-critique -> compass. Exported for the tests. */
export async function runDailyPass(
  store: LearningStore,
  now: Date,
  maxSignals: number,
  dailyWindowHours = 24,
  options: DailyPassOptions = {},
): Promise<DailyPassSummary> {
  const since = new Date(now.getTime() - dailyWindowHours * 3_600_000).toISOString();
  const signals = await store.readSignals(since, maxSignals);
  const lessons = distillSignals(signals);

  for (const lesson of lessons) await store.upsertLesson(lesson);

  let critiqueTurns = 0;
  let critiqueLessons = 0;
  let critiqueError: string | undefined;
  const critic = options.critic === null ? null : (options.critic ?? critiqueRecentConversations);
  if (critic && store.readRecentMessages) {
    const windowHours = options.critiqueWindowHours ?? 36;
    const sinceMessages = new Date(now.getTime() - windowHours * 3_600_000).toISOString();
    try {
      const turns = await store.readRecentMessages(
        sinceMessages,
        options.maxConversationTurns ?? 120,
      );
      critiqueTurns = turns.length;
      if (turns.length > 0) {
        const existing = await store.readLessons();
        const proposed = await critic({ turns, now, existing });
        for (const lesson of proposed) await store.upsertLesson(lesson);
        critiqueLessons = proposed.length;
      }
    } catch (error) {
      critiqueError = (error instanceof Error ? error.message : String(error)).slice(0, 300);
    }
  }

  const all = await store.readLessons();
  const merge = selectActiveLessons(all, now);
  if (merge.retireIds.length > 0) await store.retireLessons(merge.retireIds);

  const built = buildCompass(merge.active);
  await store.writeCompass({
    compass: built.text,
    lessonsUsed: built.lessonsUsed,
    checksum: built.checksum,
    kind: "daily",
  });
  await store.markProcessed(signals.map((signal) => signal.id));

  return {
    signals: signals.length,
    lessons: lessons.length,
    compassChars: built.text.length,
    critiqueTurns,
    critiqueLessons,
    ...(critiqueError ? { critiqueError } : {}),
  };
}

/** Weekly pass: merge + retirement + compass. Exported for the tests. */
export async function runWeeklyPass(
  store: LearningStore,
  now: Date,
): Promise<WeeklyPassSummary> {
  const all = await store.readLessons();
  const merge = selectActiveLessons(all, now);
  if (merge.retireIds.length > 0) await store.retireLessons(merge.retireIds);

  const built = buildCompass(merge.active);
  await store.writeCompass({
    compass: built.text,
    lessonsUsed: built.lessonsUsed,
    checksum: built.checksum,
    kind: "weekly",
  });

  return {
    activeLessons: merge.active.length,
    retired: merge.retireIds.length,
    compassChars: built.text.length,
  };
}

export async function runLearningTick(
  options: LearningTickOptions = {},
): Promise<LearningTickResult> {
  const enabled = options.enabled ?? learningEnabled();
  if (!enabled) return { skipped: "disabled" };

  const store = options.store ?? createSupabaseLearningStore();
  const now = options.now ?? new Date();
  const due = await store.runsDue();
  const dailyDue = options.force ? true : due.dailyDue;
  const weeklyDue = due.weeklyDue;
  if (!dailyDue && !weeklyDue) return { skipped: "not_due" };

  const result: LearningTickResult = {};
  if (dailyDue) {
    result.daily = await runDailyPass(
      store,
      now,
      options.maxSignals ?? learningMaxSignals(),
      options.dailyWindowHours ?? 168,
      {
        critic: options.critic,
        critiqueWindowHours: options.critiqueWindowHours,
        maxConversationTurns: options.maxConversationTurns,
      },
    );
  }
  if (weeklyDue) {
    result.weekly = await runWeeklyPass(store, now);
  }
  return result;
}
