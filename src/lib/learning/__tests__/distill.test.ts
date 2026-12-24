import { describe, expect, it } from "vitest";

import type { LearningSignalRow, LearningSignalType } from "@/lib/learning/contracts";
import { confidenceFor, distillSignals, ruleForSignal } from "@/lib/learning/distill";

function signal(
  id: string,
  type: LearningSignalType,
  lessonKey: string,
  repeat = 1,
): LearningSignalRow {
  return {
    id,
    userId: "user-1",
    type,
    payload: { lesson_key: lessonKey, repeat },
    createdAt: "2026-12-15T08:00:00.000Z",
    processedAt: null,
  };
}

describe("confidenceFor", () => {
  it("rises with evidence and never reaches certainty", () => {
    expect(confidenceFor(3)).toBe(0.75);
    expect(confidenceFor(10)).toBe(0.95);
    expect(confidenceFor(100)).toBe(0.95);
  });
});

describe("distillSignals", () => {
  it("ignores a habit that happened fewer than three times", () => {
    expect(distillSignals([signal("1", "correction", "correction"), signal("2", "correction", "correction")]))
      .toEqual([]);
  });

  it("turns three corrections into one canonical reasoning lesson", () => {
    const lessons = distillSignals([
      signal("1", "correction", "correction"),
      signal("2", "correction", "correction"),
      signal("3", "correction", "correction"),
    ]);
    expect(lessons).toHaveLength(1);
    expect(lessons[0]).toMatchObject({
      category: "reasoning",
      signature: "review-before-send",
      evidence: 3,
      confidence: 0.75,
    });
    expect(lessons[0]?.lesson).toContain("راجع الجواب");
  });

  it("sums the repeat weight recorded by the dedupe RPC", () => {
    const lessons = distillSignals([
      signal("1", "style_preference", "style:short", 2),
      signal("2", "style_preference", "style:short", 1),
    ]);
    expect(lessons[0]).toMatchObject({ signature: "short-by-default", evidence: 3 });
  });

  it("ignores unknown or non-actionable lesson keys", () => {
    expect(
      distillSignals([
        signal("1", "positive", "positive"),
        signal("2", "positive", "positive"),
        signal("3", "positive", "positive"),
        signal("4", "correction", "unknown-rule"),
      ]),
    ).toEqual([]);
  });

  it("turns three negative reactions into the rephrase lesson", () => {
    const lessons = distillSignals([
      signal("1", "negative", "negative"),
      signal("2", "negative", "negative"),
      signal("3", "negative", "negative"),
    ]);
    expect(lessons).toHaveLength(1);
    expect(lessons[0]).toMatchObject({
      category: "tone",
      signature: "apologize-and-rephrase",
      evidence: 3,
      confidence: 0.75,
    });
  });

  it("is deterministic: same signals, same ordered output", () => {
    const signals = [
      signal("1", "correction", "correction"),
      signal("2", "correction", "correction"),
      signal("3", "correction", "correction"),
      signal("4", "style_preference", "style:arabic"),
      signal("5", "style_preference", "style:arabic"),
      signal("6", "style_preference", "style:arabic"),
    ];
    expect(distillSignals(signals).map((lesson) => lesson.signature)).toEqual([
      "arabic-script-when-asked",
      "review-before-send",
    ]);
  });
});

describe("ruleForSignal", () => {
  it("requires a string lesson key", () => {
    const base = signal("1", "correction", "correction");
    expect(ruleForSignal({ ...base, payload: {} })).toBeNull();
    expect(ruleForSignal({ ...base, payload: { lesson_key: 42 } })).toBeNull();
  });
});
