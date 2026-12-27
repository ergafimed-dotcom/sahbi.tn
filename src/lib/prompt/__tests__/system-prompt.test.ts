import { describe, expect, it } from "vitest";

import { buildSystemPrompt, tunisClock } from "@/lib/prompt/system-prompt";

describe("tunisClock", () => {
  it("converts UTC to the Tunis wall clock (no DST)", () => {
    const clock = tunisClock(new Date("2026-12-12T09:05:00.000Z"));
    expect(clock.date).toBe("2026-12-12");
    expect(clock.time).toBe("10:05");
    expect(clock.weekday).toBe("السبت");
    expect(clock.iso).toBe("2026-12-12 10:05");
  });

  it("rolls over midnight correctly", () => {
    const clock = tunisClock(new Date("2026-12-12T23:30:00.000Z"));
    expect(clock.date).toBe("2026-12-13");
    expect(clock.time).toBe("00:30");
  });
});

describe("buildSystemPrompt", () => {
  it("injects the live Tunis date and time on every call", () => {
    const prompt = buildSystemPrompt({ now: new Date("2026-12-12T09:05:00.000Z") });
    expect(prompt).toContain("2026-12-12");
    expect(prompt).toContain("10:05");
    expect(prompt).toContain("Africa/Tunis");
    expect(prompt).toContain("غدوة");
  });

  it("always carries the dialect core and the selected skill", () => {
    const prompt = buildSystemPrompt({
      now: new Date("2026-12-12T09:05:00.000Z"),
      skills: ["bills"],
    });
    expect(prompt).toContain("الدارجة التونسية");
    expect(prompt).toContain("الفواتير والخدمات");
  });

  it("keeps the durable memory and flags a degraded context", () => {
    const prompt = buildSystemPrompt({
      now: new Date("2026-12-12T09:05:00.000Z"),
      durable: "اسم المستخدم: أمين.",
      degraded: ["سجل الأفعال"],
    });
    expect(prompt).toContain("اسم المستخدم: أمين");
    expect(prompt).toContain("سجل الأفعال");
    expect(prompt).toContain("ما تفسّرش غياب المعلومة بنكران");
  });

  it("omits the memory section when there is nothing stored", () => {
    const prompt = buildSystemPrompt({ now: new Date("2026-12-12T09:05:00.000Z") });
    expect(prompt).not.toContain("## الذاكرة الدائمة");
  });

  it("forbids inventing facts and unconfirmed executions", () => {
    const prompt = buildSystemPrompt({ now: new Date("2026-12-12T09:05:00.000Z") });
    expect(prompt).toContain("ما تخترعش");
    expect(prompt).toContain("بلا تأكيد صريح");
  });

  it("tells Telegram the chat is free and never says it consumes credits", () => {
    const prompt = buildSystemPrompt({
      now: new Date("2026-12-12T09:05:00.000Z"),
      channel: "telegram",
    });
    expect(prompt).toContain("ما تخصمش من رصيد النقاط");
    expect(prompt).toContain("ما تقولش «كل محادثة تستهلك من الرصيد»");
  });

  it("never turns a person mentioned in the chat into the user's name", () => {
    const prompt = buildSystemPrompt({ now: new Date("2026-12-12T09:05:00.000Z") });
    expect(prompt).toContain("ما هيش بالضرورة اسم المستخدم");
    expect(prompt).toContain("ما تقولّوش «أنت فلان»");
  });

  it("shapes practical answers: summary first, short steps, fast summaries", () => {
    const prompt = buildSystemPrompt({ now: new Date("2026-12-12T09:05:00.000Z") });
    expect(prompt).toContain("## شكل الجواب");
    expect(prompt).toContain("خلاصة مباشرة");
    expect(prompt).toContain("خطوات مرقّمة");
    expect(prompt).toContain("«لخّص»، «قصّر»، «عاود صياغتها»");
    expect(prompt).toContain("متابعة لسياق سابق");
  });

  it("never denies web search and pins the latest name", () => {
    const prompt = buildSystemPrompt({ now: new Date("2026-12-12T09:05:00.000Z") });
    expect(prompt).toContain("sahbi_web_search");
    expect(prompt).toContain("ما عنديش إنترنت");
    expect(prompt).toContain("آخر اسم قاله المستخدم");
    expect(prompt).toContain("2-4 جمل");
  });

  it("forbids inventing cloud page links", () => {
    const prompt = buildSystemPrompt({ now: new Date("2026-12-12T09:05:00.000Z") });
    expect(prompt).toContain("ممنوع تكتب ولا تخترع");
    expect(prompt).toContain("https://my.sahbi.tn/");
    expect(prompt).toContain("أداة نشر ناجحة ومؤكدة");
  });

  it("forbids promising a follow-up that cannot be scheduled", () => {
    const prompt = buildSystemPrompt({ now: new Date("2026-12-12T09:05:00.000Z") });
    expect(prompt).toContain("ما توعدش بمتابعة");
    expect(prompt).toContain("نرجعلك بعد 5 دقائق");
    expect(prompt).toContain("ما تنجمش تتفقّد وحدك");
  });

  it("states the official site channel: sahbi.tn, text only, never WhatsApp", () => {
    const prompt = buildSystemPrompt({
      now: new Date("2026-12-12T09:05:00.000Z"),
      channel: "site",
    });
    expect(prompt).toContain("الموقع الرسمي sahbi.tn");
    expect(prompt).toContain("موش عبر واتساب");
    expect(prompt).toContain("محاور نصي فقط");
    expect(prompt).toContain("ما فمّاش رسائل صوتية");
    expect(prompt).toContain("دارجة تونسية");
  });

  it("bans the long dash and caps the default answer length", () => {
    const prompt = buildSystemPrompt({ now: new Date("2026-12-12T09:05:00.000Z") });
    expect(prompt).toContain("ممنوع المطة الطويلة");
    expect(prompt).toContain("مركز وسريع");
    expect(prompt).toContain("ممنوع السرد المطوّل");
  });
});
