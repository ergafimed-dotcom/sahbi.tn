import { describe, expect, it } from "vitest";

import { DEFAULT_BOT_CONFIG } from "@/lib/config/bot-config";

import { buildSystemPrompt, renderPersona } from "../system-prompt";

describe("persona from bot_config", () => {
  it("renders configured fields and skips empty ones", () => {
    const block = renderPersona({ name: "Sahbi", tone: "مباشر" });
    expect(block).toContain("## الشخصية");
    expect(block).toContain("الاسم: Sahbi");
    expect(block).toContain("النبرة: مباشر");
    expect(block).not.toContain("اللغة");
  });

  it("returns null without a usable persona", () => {
    expect(renderPersona(undefined)).toBeNull();
    expect(renderPersona({})).toBeNull();
  });

  it("includes the persona in the assembled prompt", () => {
    const prompt = buildSystemPrompt({
      now: new Date("2026-12-13T10:00:00Z"),
      persona: { identity: "أنا Sahbi التونسي." },
    });
    expect(prompt).toContain("أنا Sahbi التونسي.");
  });

  it("keeps the zero-credit copy free of over-promises", () => {
    const copy = String(DEFAULT_BOT_CONFIG["copy.out_of_credits"]);
    expect(copy).not.toContain("بلا حدود");
    expect(copy).toContain("sahbi.tn/tarifs");
    expect(copy).toContain("Pro");
    expect(copy).toContain("Studio Pro");
  });

  it("mirrors the user script, including Arabizi, and checks spelling", () => {
    const prompt = buildSystemPrompt({
      now: new Date("2026-12-13T10:00:00Z"),
      arabicInvite: "اكتبلي بالحروف العربية إذا تحب",
    });
    expect(prompt).toContain("Arabizi");
    expect(prompt).toContain("3=ع");
    expect(prompt).toContain("اكتبلي بالحروف العربية إذا تحب");
    expect(prompt).toContain("بالطبيعة");
    expect(prompt).toContain("أصابع الاتهام");
    expect(prompt).toContain("مريقل");
    expect(prompt).toContain("المراجعة الذاتية");
    expect(prompt).toContain("الصدق التشغيلي");
  });

  it("omits the Arabic invite block when nothing is configured", () => {
    const prompt = buildSystemPrompt({ now: new Date("2026-12-13T10:00:00Z") });
    expect(prompt).not.toContain("دعوة لطيفة للحرف العربي");
  });

  it("seeds the initiative rules in the defaults", () => {
    expect(DEFAULT_BOT_CONFIG["weights.initiative_window_hours"]).toBe(20);
    expect(DEFAULT_BOT_CONFIG["weights.initiative_daily_max"]).toBe(3);
    expect(Array.isArray(DEFAULT_BOT_CONFIG["initiative.topic"])).toBe(true);
  });
});
