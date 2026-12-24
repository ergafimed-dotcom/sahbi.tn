import { describe, expect, it } from "vitest";

import { stripEmDashes } from "@/lib/text/style";

describe("stripEmDashes", () => {
  it("replaces an em dash with a plain hyphen", () => {
    expect(stripEmDashes("الصفحة جاهزة — حل الرابط")).toBe("الصفحة جاهزة - حل الرابط");
  });

  it("handles glued and repeated dashes", () => {
    expect(stripEmDashes("a—b")).toBe("a - b");
    expect(stripEmDashes("a——b")).toBe("a - b");
    expect(stripEmDashes("a ― b")).toBe("a - b");
  });

  it("keeps every other dash and punctuation", () => {
    const text = "من 2–3 دقائق: my-page-1 و 10-15 و WA.ME-REF-ABCD12";
    expect(stripEmDashes(text)).toBe(text);
    expect(stripEmDashes("- عادي")).toBe("- عادي");
  });

  it("never leaves double spaces or a trailing separator", () => {
    expect(stripEmDashes("جملة   —   أخرى")).toBe("جملة - أخرى");
    expect(stripEmDashes("سطر\n  —  بداية")).toBe("سطر\n- بداية");
  });

  it("returns a dash-free text untouched", () => {
    const text = "أهلا بيك، شنوة تحب نعملو؟";
    expect(stripEmDashes(text)).toBe(text);
  });
});
