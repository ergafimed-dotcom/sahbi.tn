import { describe, expect, it } from "vitest";

import { stripClosingPressure } from "../closing-pressure";

describe("stripClosingPressure", () => {
  it("drops a generic closing offer after real content", () => {
    expect(stripClosingPressure("هاك الفاتورة: 120 دينار. شنوة تحب نعملو توا؟")).toBe(
      "هاك الفاتورة: 120 دينار.",
    );
    expect(stripClosingPressure("المجموع 120 د.\nتحب نعاونك في حاجة أخرى؟")).toBe(
      "المجموع 120 د.",
    );
    expect(stripClosingPressure("باهي، التذكير مسجّل. تحب نزيدو حاجة؟")).toBe(
      "باهي، التذكير مسجّل.",
    );
    expect(stripClosingPressure("Salam! Kifech najem n3awnek lyom?")).toBe("Salam!");
    expect(stripClosingPressure("bahi, l'rappel msa7el. Kifach n3awnek lyom?")).toBe(
      "bahi, l'rappel msa7el.",
    );
  });

  it("removes two stacked offers", () => {
    expect(
      stripClosingPressure("النتيجة جاهزة. تحب نزيدو حاجة؟ تحب نعاونك في حاجة أخرى؟"),
    ).toBe("النتيجة جاهزة.");
  });

  it("keeps a real question that is not a generic offer", () => {
    expect(stripClosingPressure("هاك الفاتورة. وقتاش آخر أجل للخلاص؟")).toBe(
      "هاك الفاتورة. وقتاش آخر أجل للخلاص؟",
    );
  });

  it("keeps the question when there is nothing else to say", () => {
    expect(stripClosingPressure("شنوة تحب نعملك اليوم؟")).toBe("شنوة تحب نعملك اليوم؟");
  });

  it("leaves plain statements untouched", () => {
    expect(stripClosingPressure("باهي، التذكير مسجّل.")).toBe("باهي، التذكير مسجّل.");
    expect(stripClosingPressure("")).toBe("");
  });
});
