import { describe, expect, it } from "vitest";

import {
  MAX_ROUTED_SKILLS,
  renderSkills,
  selectSkills,
  SKILL_CHAR_BUDGET,
  skillBlockForText,
} from "@/skills/router";

import { TUNISIAN_DERJA_ROUTING_CASES } from "./fixtures/tunisian-derja";

describe("selectSkills", () => {
  it("routes a bill question to the bills playbook", () => {
    expect(selectSkills("خلّص فاتورة الضو متاع STEG")).toContain("bills");
  });

  it("routes budget wording to the money playbook", () => {
    expect(selectSkills("نحب نعمل ميزانية للشهر هذا")).toContain("money");
  });

  it("routes passport/admin wording to admin", () => {
    expect(selectSkills("بغيت نجدد جواز السفر")).toContain("admin");
  });

  it("routes CV wording to work-study", () => {
    expect(selectSkills("اكتبلي CV بسيط")).toContain("work-study");
  });

  it("routes a suspicious link to trust-safety", () => {
    expect(selectSkills("وصلني رابط مشبوه على واتساب")).toContain("trust-safety");
  });

  it("routes summarise/compare wording to task-craft", () => {
    expect(selectSkills("لخّصلي هالملاحظات في جدول")).toContain("task-craft");
  });

  it("routes day planning to its own playbook", () => {
    expect(selectSkills("نظّملي يومي، مشغول برشا وما نلحقش")).toContain("day-planning");
  });

  it("routes a small decision or a message to quick-decisions", () => {
    expect(selectSkills("محتار بين زوز خدمات، اكتبلي رسالة للمدير")).toContain(
      "quick-decisions",
    );
  });

  it("routes revision and exams to study-summary", () => {
    expect(selectSkills("عندي امتحان، كيفاش نراجع ونلخّص")).toContain("study-summary");
  });

  it("routes stress and scattered thoughts to calm-focus", () => {
    expect(selectSkills("قاعد نتششت وضايقني الضغط، ما نجمش نركز")).toContain(
      "calm-focus",
    );
  });

  it("routes shorten/rewrite wording to task-craft", () => {
    expect(selectSkills("قصّرلي هذا النص وعاود صياغته")).toContain("task-craft");
    expect(selectSkills("summarize this for WhatsApp")).toContain("task-craft");
  });

  it("never routes more than the cap", () => {
    const ids = selectSkills(
      "فاتورة وميزانية وجواز سفر وCV ورابط مشبوه ولخّصلي كل شيء",
    );
    expect(ids.length).toBeLessThanOrEqual(MAX_ROUTED_SKILLS);
  });

  it("returns nothing for an empty message", () => {
    expect(selectSkills("   ")).toEqual([]);
  });

  it.each(TUNISIAN_DERJA_ROUTING_CASES)(
    "$text routes to $skill and keeps the dialect core in budget",
    ({ text, skill }) => {
      expect(selectSkills(text)).toContain(skill);
      const block = skillBlockForText(text);
      expect(block).toContain("الدارجة التونسية");
      expect(block.length).toBeLessThanOrEqual(SKILL_CHAR_BUDGET + 8);
    },
  );
});

describe("renderSkills", () => {
  it("always injects the dialect core", () => {
    const block = renderSkills([]);
    expect(block).toContain("الدارجة التونسية");
    expect(block).toContain("ما ... ش");
    expect(block).toContain("Code-switching");
    expect(block).toContain("إزاي");
  });

  it("adds the selected skill and ignores unknown ids", () => {
    const block = renderSkills(["bills", "does-not-exist"]);
    expect(block).toContain("الفواتير والخدمات");
    expect(block).toContain("STEG");
  });

  it("stays inside the character budget", () => {
    const block = skillBlockForText(
      "فاتورة ميزانية جواز سفر CV رابط مشبوه نظّم خطة",
    );
    expect(block.length).toBeLessThanOrEqual(SKILL_CHAR_BUDGET + 8);
  });
});
