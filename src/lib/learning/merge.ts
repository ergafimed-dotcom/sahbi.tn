/**
 * Weekly merge and retirement.
 *
 * The compass must stay small and honest:
 *   - a low-confidence lesson unseen for 30 days is retired,
 *   - near-duplicate lessons (same category, Jaccard >= 0.8) are merged into
 *     the stronger one and the weaker row is retired,
 *   - at most `MAX_ACTIVE_PER_CATEGORY` lessons survive per category.
 *
 * Pure: the caller passes the lessons and the clock, so a re-run on the same
 * data always retires and keeps exactly the same rows.
 */

import type { StoredLesson } from "./contracts";
import { tokenSimilarity } from "./extract";

export const MAX_ACTIVE_PER_CATEGORY = 5;
export const RETIRE_CONFIDENCE = 0.35;
export const RETIRE_AFTER_DAYS = 30;
export const MERGE_SIMILARITY = 0.8;

export interface MergeResult {
  /** Lessons that stay active, strongest first. */
  active: StoredLesson[];
  /** Row ids to mark retired (weak, duplicate, or over the cap). */
  retireIds: string[];
}

/** Confidence, then evidence, then signature: total and stable. */
export function compareLessons(a: StoredLesson, b: StoredLesson): number {
  return (
    b.confidence - a.confidence ||
    b.evidence - a.evidence ||
    a.signature.localeCompare(b.signature)
  );
}

export function selectActiveLessons(
  lessons: readonly StoredLesson[],
  now: Date = new Date(),
): MergeResult {
  const retireIds = new Set<string>();
  const cutoff = now.getTime() - RETIRE_AFTER_DAYS * 24 * 60 * 60 * 1000;

  const candidates = lessons
    .filter((lesson) => lesson.status === "active")
    .map((lesson) => ({ ...lesson }));

  for (const lesson of candidates) {
    const seenAt = Date.parse(lesson.lastSeenAt);
    const stale = Number.isFinite(seenAt) ? seenAt < cutoff : true;
    if (lesson.confidence < RETIRE_CONFIDENCE && stale) retireIds.add(lesson.id);
  }

  const kept = candidates
    .filter((lesson) => !retireIds.has(lesson.id))
    .sort(compareLessons);

  // Merge near duplicates inside a category: keep the stronger row and sum the
  // evidence on it, retire the weaker copy.
  const merged: StoredLesson[] = [];
  for (const lesson of kept) {
    const twin = merged.find(
      (candidate) =>
        candidate.category === lesson.category &&
        tokenSimilarity(candidate.lesson, lesson.lesson) >= MERGE_SIMILARITY,
    );
    if (!twin) {
      merged.push({ ...lesson });
      continue;
    }
    if (compareLessons(lesson, twin) < 0) {
      const index = merged.indexOf(twin);
      merged[index] = {
        ...lesson,
        evidence: twin.evidence + lesson.evidence,
        confidence: Math.max(twin.confidence, lesson.confidence),
      };
      retireIds.add(twin.id);
    } else {
      twin.evidence += lesson.evidence;
      twin.confidence = Math.max(twin.confidence, lesson.confidence);
      retireIds.add(lesson.id);
    }
  }

  // Cap each category, strongest first.
  const perCategory = new Map<string, number>();
  const active: StoredLesson[] = [];
  for (const lesson of merged.sort(compareLessons)) {
    const count = perCategory.get(lesson.category) ?? 0;
    if (count >= MAX_ACTIVE_PER_CATEGORY) {
      retireIds.add(lesson.id);
      continue;
    }
    perCategory.set(lesson.category, count + 1);
    active.push(lesson);
  }

  return { active, retireIds: [...retireIds].sort() };
}
