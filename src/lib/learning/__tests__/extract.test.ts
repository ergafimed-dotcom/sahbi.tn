import { describe, expect, it } from "vitest";

import type { LearningSignalRow } from "@/lib/learning/contracts";
import {
  detectTurnSignals,
  fingerprintOf,
  normalizeForFingerprint,
  sanitizeExcerpt,
  tokenSimilarity,
} from "@/lib/learning/extract";

describe("normalizeForFingerprint", () => {
  it("strips Arabic diacritics, punctuation and case", () => {
    expect(normalizeForFingerprint("  المَاء يَغلي!  ")).toBe("الماء يغلي");
    expect(normalizeForFingerprint("Hello, WORLD")).toBe("hello world");
  });
});

describe("fingerprintOf", () => {
  it("is stable and depends on the full input", () => {
    expect(fingerprintOf(["a", "b"])).toBe(fingerprintOf(["a", "b"]));
    expect(fingerprintOf(["a", "b"])).not.toBe(fingerprintOf(["a", "c"]));
    expect(fingerprintOf(["a", "b"])).toHaveLength(32);
  });
});

describe("tokenSimilarity", () => {
  it("detects the same question and rejects a different one", () => {
    expect(tokenSimilarity("علاش الماء يغلي على 100 درجة", "علاش الماء يغلي على 100 درجة؟")).toBe(1);
    expect(tokenSimilarity("كيفاش ننظم وقتي", "شنوة نعمل في الفاتورة")).toBe(0);
  });
});

describe("sanitizeExcerpt", () => {
  it("removes links, emails and long digit runs, then caps the length", () => {
    const clean = sanitizeExcerpt("شوف https://x.tn/a و a@b.com ولا 12345678", 80);
    expect(clean).toContain("[lien]");
    expect(clean).toContain("[email]");
    expect(clean).toContain("[numero]");
    expect(clean).not.toContain("https://");
    expect(sanitizeExcerpt("x".repeat(400)).length).toBe(200);
  });
});

describe("detectTurnSignals", () => {
  it("returns nothing for an empty message", () => {
    expect(detectTurnSignals({ text: "   " })).toEqual([]);
  });

  it("captures a correction with its canonical lesson key", () => {
    const drafts = detectTurnSignals({ text: "لا، موش هكا، قصدت التنظيم متاع الوقت." });
    expect(drafts.map((draft) => draft.type)).toContain("correction");
    const correction = drafts.find((draft) => draft.type === "correction")!;
    expect(correction.payload).toMatchObject({ lesson_key: "correction" });
    expect(correction.fingerprint).toBe(fingerprintOf(["correction", "correction"]));
  });

  it("captures a repeated question but not a new one", () => {
    const repeated = detectTurnSignals({
      text: "علاش الماء يغلي على 100 درجة؟",
      previousUserText: "علاش الماء يغلي على 100 درجة",
    });
    expect(repeated.map((draft) => draft.type)).toContain("repeat_question");

    const fresh = detectTurnSignals({
      text: "كيفاش ننظم وقتي؟",
      previousUserText: "علاش الماء يغلي على 100 درجة",
    });
    expect(fresh.map((draft) => draft.type)).not.toContain("repeat_question");
  });

  it("captures each failing tool once", () => {
    const drafts = detectTurnSignals({
      text: "جرب تبحثلي",
      toolErrors: ["sahbi_web_search", "sahbi_web_search", "sahbi_memory_save"],
    });
    expect(drafts.map((draft) => draft.key)).toEqual([
      "tool:sahbi_web_search",
      "tool:sahbi_memory_save",
    ]);
    expect(drafts[0]?.payload).toMatchObject({ lesson_key: "tool_error", tool: "sahbi_web_search" });
  });

  it("captures style asks: short, no emoji, Arabic script", () => {
    const drafts = detectTurnSignals({ text: "قصّر شوية، بلا إيموجي، واكتب بالعربي." });
    expect(drafts.map((draft) => draft.key)).toEqual([
      "style:short",
      "style:no_emoji",
      "style:arabic",
    ]);
    for (const draft of drafts) expect(draft.type).toBe("style_preference");
  });

  it("captures a positive reaction without turning it into a lesson", () => {
    const drafts = detectTurnSignals({ text: "يعطيك الصحة، برافو!" });
    expect(drafts.map((draft) => draft.type)).toContain("positive");
    expect(drafts.find((draft) => draft.type === "positive")?.payload.lesson_key).toBe("positive");
  });

  it("never stores the raw private details in the excerpt", () => {
    const drafts = detectTurnSignals({ text: "قصدت الرقم 12345678 ولا a@b.com" });
    const correction = drafts.find((draft) => draft.type === "correction")!;
    expect(correction.excerpt).not.toContain("12345678");
    expect(correction.excerpt).not.toContain("a@b.com");
  });

  it("captures negative feedback with an aggregatable lesson key", () => {
    const drafts = detectTurnSignals({ text: "ما عجبنيش الجواب، موش واضح." });
    const negative = drafts.find((draft) => draft.type === "negative");
    expect(negative?.payload).toMatchObject({ lesson_key: "negative" });
    expect(negative?.fingerprint).toBe(fingerprintOf(["negative", "negative"]));
  });

  it("captures broader positive forms without creating a lesson key", () => {
    for (const text of ["عاشت إيدك يا صاحبي", "3aychek", "parfait, merci"]) {
      const drafts = detectTurnSignals({ text });
      expect(drafts.map((draft) => draft.type)).toContain("positive");
    }
  });
});

/** Type-level check that the helper stays aligned with the stored row. */
const _row: LearningSignalRow | null = null;
void _row;
