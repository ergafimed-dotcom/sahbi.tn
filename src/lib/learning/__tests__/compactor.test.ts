import { describe, expect, it } from "vitest";

import type { StoredLesson } from "@/lib/learning/contracts";
import {
  LESSONS_PER_CATEGORY,
  buildCompass,
  compassChecksum,
} from "@/lib/learning/compactor";

function lesson(overrides: Partial<StoredLesson> & { id: string }): StoredLesson {
  return {
    id: overrides.id,
    category: overrides.category ?? "tone",
    lesson: overrides.lesson ?? `درس ${overrides.id}`,
    signature: overrides.signature ?? `sig-${overrides.id}`,
    confidence: overrides.confidence ?? 0.8,
    evidence: overrides.evidence ?? 3,
    status: overrides.status ?? "active",
    lastSeenAt: "2026-12-14T10:00:00.000Z",
  };
}

describe("buildCompass", () => {
  it("is empty when no lesson is active", () => {
    expect(buildCompass([])).toEqual({ text: "", lessonsUsed: 0, checksum: compassChecksum("") });
  });

  it("keeps at most four lessons per category, strongest first", () => {
    const lessons = Array.from({ length: LESSONS_PER_CATEGORY + 2 }, (_, index) =>
      lesson({
        id: `l${index}`,
        category: "tone",
        confidence: 0.9 - index * 0.01,
        lesson: `قاعدة ${index}`,
      }),
    );
    const built = buildCompass(lessons);
    expect(built.lessonsUsed).toBe(LESSONS_PER_CATEGORY);
    expect(built.text).toContain("النبرة:");
    expect(built.text).toContain("قاعدة 0");
    expect(built.text).not.toContain("قاعدة 4");
  });

  it("keeps the fixed category order regardless of input order", () => {
    const built = buildCompass([
      lesson({ id: "tool", category: "tool_usage", lesson: "أداة" }),
      lesson({ id: "dialect", category: "dialect", lesson: "لهجة" }),
      lesson({ id: "tone", category: "tone", lesson: "نبرة" }),
    ]);
    expect(built.text.indexOf("اللهجة:")).toBeLessThan(built.text.indexOf("النبرة:"));
    expect(built.text.indexOf("النبرة:")).toBeLessThan(built.text.indexOf("الأدوات:"));
  });

  it("never exceeds the character cap and skips a block that would overflow", () => {
    const long = "كلمة ".repeat(120).trim();
    const built = buildCompass(
      [
        lesson({ id: "tone", category: "tone", lesson: long }),
        lesson({ id: "dialect", category: "dialect", lesson: "قصير" }),
      ],
      60,
    );
    expect(built.text.length).toBeLessThanOrEqual(60);
    // The first (huge) block is skipped, the small later one still fits.
    expect(built.text).toContain("اللهجة:");
    expect(built.text).not.toContain("النبرة:");
  });

  it("is deterministic and produces a stable checksum", () => {
    const lessons = [lesson({ id: "a" }), lesson({ id: "b", category: "dialect" })];
    const first = buildCompass(lessons);
    const second = buildCompass([...lessons].reverse());
    expect(first.text).toBe(second.text);
    expect(first.checksum).toHaveLength(16);
    expect(first.checksum).toBe(compassChecksum(first.text));
  });

  it("ignores retired lessons", () => {
    const built = buildCompass([lesson({ id: "x", status: "retired", lesson: "قديم" })]);
    expect(built.text).toBe("");
  });
});
