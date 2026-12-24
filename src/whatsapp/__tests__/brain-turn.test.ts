import { describe, expect, it } from "vitest";

import { TUNISIAN_DERJA_ROUTING_CASES } from "@/skills/__tests__/fixtures/tunisian-derja";
import { buildBrainPrompt } from "@/whatsapp/brain-turn";

const history = [
  { role: "user" as const, text: "نحب خطة سفر لتونس 3 أيام" },
  { role: "model" as const, text: "هاك خطة..." },
];

describe("buildBrainPrompt", () => {
  it("builds the unified prompt with the Tunis clock and routed skills", () => {
    const turn = buildBrainPrompt({
      text: "خلّص فاتورة الضو",
      history: [],
      now: new Date("2026-12-12T09:05:00.000Z"),
    });
    expect(turn.systemPrompt).toContain("2026-12-12");
    expect(turn.systemPrompt).toContain("10:05");
    expect(turn.systemPrompt).toContain("Africa/Tunis");
    expect(turn.systemPrompt).toContain("الفواتير والخدمات");
    expect(turn.skills).toContain("bills");
    expect(turn.userMessage).toBe("خلّص فاتورة الضو");
  });

  it("points a short follow-up at the previous user topic", () => {
    const turn = buildBrainPrompt({ text: "كمّل", history });
    expect(turn.userMessage).toContain("خطة سفر");
    expect(turn.userMessage).toContain("كمّل");
  });

  it("keeps the quoted message before the current text", () => {
    const turn = buildBrainPrompt({
      text: "علاش؟",
      quotedText: "البريد اتبعت",
      history,
    });
    expect(turn.userMessage).toContain("البريد اتبعت");
    expect(turn.userMessage).toContain("علاش؟");
  });

  it("carries durable memory and a degraded-context notice", () => {
    const turn = buildBrainPrompt({
      text: "قداش عندي؟",
      history: [],
      durable: "اسم المستخدم: أمين.",
      degraded: ["سجل الأفعال"],
    });
    expect(turn.systemPrompt).toContain("اسم المستخدم: أمين");
    expect(turn.systemPrompt).toContain("سجل الأفعال");
    expect(turn.systemPrompt).toContain("ما تفسّرش غياب المعلومة بنكران");
  });

  it.each(TUNISIAN_DERJA_ROUTING_CASES)(
    "$text reaches $skill with the Tunis clock and dialect core",
    ({ text, skill }) => {
      const turn = buildBrainPrompt({
        text,
        history: [],
        now: new Date("2026-12-12T09:05:00.000Z"),
      });
      expect(turn.skills).toContain(skill);
      expect(turn.systemPrompt).toContain("2026-12-12");
      expect(turn.systemPrompt).toContain("10:05");
      expect(turn.systemPrompt).toContain("الدارجة التونسية");
      expect(turn.userMessage).toBe(text);
    },
  );
});
