/**
 * The learning tick, called by the durable-jobs cron (`/api/jobs/run`).
 *
 * Two cycles, both idempotent and bounded:
 *   - daily: read recent unprocessed signals (7-day catch-up window), distil
 *     repeated habits, upsert the lessons, rebuild the compass and mark the
 *     signals processed;
 *   - weekly: merge near-duplicates, retire weak/stale lessons and rebuild the
 *     compass.
 *
 * A failed write leaves the signals unprocessed, so the next tick retries
 * them instead of silently losing the observation.
 */

import { buildCompass } from "./compactor";
import { distillSignals } from "./distill";
import { learningEnabled, learningMaxSignals } from "./enabled";
import { selectActiveLessons } from "./merge";
import { createSupabaseLearningStore, type LearningStore } from "./store";

export interface DailyPassSummary {
  signals: number;
  lessons: number;
  compassChars: number;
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
}

export interface LearningTickResult {
  skipped?: "disabled" | "not_due";
  daily?: DailyPassSummary;
  weekly?: WeeklyPassSummary;
}

/** Daily pass: signals -> lessons -> compass. Exported for the tests. */
export async function runDailyPass(
  store: LearningStore,
  now: Date,
  maxSignals: number,
  dailyWindowHours = 24,
): Promise<DailyPassSummary> {
  const since = new Date(now.getTime() - dailyWindowHours * 3_600_000).toISOString();
  const signals = await store.readSignals(since, maxSignals);
  const lessons = distillSignals(signals);

  for (const lesson of lessons) await store.upsertLesson(lesson);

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

  return { signals: signals.length, lessons: lessons.length, compassChars: built.text.length };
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
  if (!due.dailyDue && !due.weeklyDue) return { skipped: "not_due" };

  const result: LearningTickResult = {};
  if (due.dailyDue) {
    result.daily = await runDailyPass(
      store,
      now,
      options.maxSignals ?? learningMaxSignals(),
      options.dailyWindowHours ?? 168,
    );
  }
  if (due.weeklyDue) {
    result.weekly = await runWeeklyPass(store, now);
  }
  return result;
}
