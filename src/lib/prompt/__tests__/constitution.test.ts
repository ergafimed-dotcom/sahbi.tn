import { describe, expect, it } from "vitest";

import { SAHBI_CONSTITUTION, withConstitution } from "@/lib/prompt/constitution";
import { buildSystemPrompt } from "@/lib/prompt/system-prompt";

describe("SAHBI_CONSTITUTION", () => {
  it("pins the identity, the Tunisian dialect and the truth rules", () => {
    expect(SAHBI_CONSTITUTION).toContain("صاحبي");
    expect(SAHBI_CONSTITUTION).toContain("الدارجة التونسية");
    expect(SAHBI_CONSTITUTION).toContain("بزاف");
    expect(SAHBI_CONSTITUTION).toContain("ما تخترعش");
    expect(SAHBI_CONSTITUTION).toContain("ما تكشفش أسماء الموديلات");
  });
});

describe("withConstitution", () => {
  it("prefixes a plain prompt and keeps it intact", () => {
    const wrapped = withConstitution("  نظام قديم  ");
    expect(wrapped.startsWith(SAHBI_CONSTITUTION)).toBe(true);
    expect(wrapped.endsWith("نظام قديم")).toBe(true);
  });

  it("forces one HTML document for page generators", () => {
    const wrapped = withConstitution("You build pages.", { format: "html" });
    expect(wrapped).toContain("HTML5 وحدة كاملة");
    expect(wrapped).toContain("بلا Markdown");
    expect(wrapped.endsWith("You build pages.")).toBe(true);
  });

  it("returns only the head for an empty prompt", () => {
    expect(withConstitution("   ")).toBe(SAHBI_CONSTITUTION);
  });
});

describe("buildSystemPrompt constitution", () => {
  it("starts with the shared constitution and injects the compass", () => {
    const prompt = buildSystemPrompt({
      now: new Date("2026-12-12T09:05:00.000Z"),
      compass: "- [tone] جاوب بجملة واحدة كي المستخدم يستعجل.",
    });
    expect(prompt.startsWith(SAHBI_CONSTITUTION)).toBe(true);
    expect(prompt).toContain("## بوصلة التطوير النشطة");
    expect(prompt).toContain("جاوب بجملة واحدة");
  });

  it("omits the compass block when nothing is distilled yet", () => {
    const prompt = buildSystemPrompt({ now: new Date("2026-12-12T09:05:00.000Z") });
    expect(prompt).not.toContain("## بوصلة التطوير النشطة");
  });
});
