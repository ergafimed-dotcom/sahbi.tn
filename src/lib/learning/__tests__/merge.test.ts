import { describe, expect, it } from "vitest";

import {
  MAX_ACTIVE_PER_CATEGORY,
  RETIRE_AFTER_DAYS,
  selectActiveLessons,
} from "@/lib/learning/merge";
import type { LessonCategory, StoredLesson } from "@/lib/learning/contracts";

const now = new Date("2026-12-15T10:00:00.000Z");

function lesson(overrides: Partial<StoredLesson> & { id: string }): StoredLesson {
  const category: LessonCategory = overrides.category ?? "tone";
  return {
    id: overrides.id,
    category,
    lesson: overrides.lesson ?? `درس ${overrides.id}`,
    signature: overrides.signature ?? `sig-${overrides.id}`,
    confidence: overrides.confidence ?? 0.8,
    evidence: overrides.evidence ?? 3,
    status: overrides.status ?? "active",
    lastSeenAt: overrides.lastSeenAt ?? "2026-12-14T10:00:00.000Z",
  };
}

describe("selectActiveLessons", () => {
  it("retires a weak lesson that has not been seen for 30 days", () => {
    const stale = lesson({
      id: "stale",
      confidence: 0.2,
      lastSeenAt: new Date(
        now.getTime() - (RETIRE_AFTER_DAYS + 1) * 24 * 60 * 60 * 1000,
      ).toISOString(),
    });
    const result = selectActiveLessons([stale, lesson({ id: "fresh" })], now);
    expect(result.retireIds).toEqual(["stale"]);
    expect(result.active.map((item) => item.id)).toEqual(["fresh"]);
  });

  it("keeps a weak but recent lesson (it may still gain evidence)", () => {
    const result = selectActiveLessons([lesson({ id: "weak", confidence: 0.2 })], now);
    expect(result.retireIds).toEqual([]);
  });

  it("ignores already retired rows", () => {
    const result = selectActiveLessons([lesson({ id: "old", status: "retired" })], now);
    expect(result.active).toEqual([]);
    expect(result.retireIds).toEqual([]);
  });

  it("merges a near-duplicate with the stronger lesson and retires the weaker row", () => {
    const strong = lesson({
      id: "strong",
      category: "tone",
      confidence: 0.9,
      evidence: 5,
      lesson: "خلّي الردود قصيرة افتراضياً كي المستخدم يطلب الاختصار بانتظام.",
      signature: "short-a",
    });
    const weak = lesson({
      id: "weak",
      category: "tone",
      confidence: 0.7,
      evidence: 2,
      lesson: "خلّي الردود قصيرة افتراضياً كي المستخدم يطلب الاختصار.",
      signature: "short-b",
    });
    const result = selectActiveLessons([weak, strong], now);
    expect(result.active).toHaveLength(1);
    expect(result.active[0]).toMatchObject({ id: "strong", evidence: 7, confidence: 0.9 });
    expect(result.retireIds).toEqual(["weak"]);
  });

  it("never merges lessons across categories", () => {
    const text = "نفس الصياغة بالضبط تقريباً في كل مرة.";
    const tone = lesson({ id: "tone", category: "tone", lesson: text });
    const reasoning = lesson({ id: "reasoning", category: "reasoning", lesson: text });
    const result = selectActiveLessons([tone, reasoning], now);
    expect(result.active.map((item) => item.id).sort()).toEqual(["reasoning", "tone"]);
  });

  it("caps a category and retires the weakest overflow", () => {
    const lessons = Array.from({ length: MAX_ACTIVE_PER_CATEGORY + 2 }, (_, index) =>
      lesson({
        id: `l${index}`,
        category: "tone",
        confidence: 0.9 - index * 0.01,
        lesson: `قاعدة مختلفة تماماً رقم ${index}: كلمات${index} فريدة${index} ومختلفة.`,
      }),
    );
    const result = selectActiveLessons(lessons, now);
    expect(result.active).toHaveLength(MAX_ACTIVE_PER_CATEGORY);
    expect(result.retireIds.sort()).toEqual(["l5", "l6"]);
  });

  it("is deterministic for the same input", () => {
    const lessons = [
      lesson({ id: "a", confidence: 0.8 }),
      lesson({ id: "b", confidence: 0.8 }),
      lesson({ id: "c", confidence: 0.6 }),
    ];
    expect(selectActiveLessons(lessons, now)).toEqual(selectActiveLessons([...lessons].reverse(), now));
  });
});
