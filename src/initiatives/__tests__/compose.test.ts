import { describe, expect, it } from "vitest";

import { canInitiate, composeInitiative } from "../compose";

const NOW = new Date("2026-12-14T12:00:00Z");
const hoursAgo = (hours: number): Date => new Date(NOW.getTime() - hours * 3_600_000);

const BASE_WINDOW = {
  now: NOW,
  lastUserMessageAt: hoursAgo(2),
  lastMessageAt: hoursAgo(2),
  lastSentAt: null,
  sentToday: 0,
};

describe("canInitiate (20-hour rule)", () => {
  it("allows a quiet conversation inside the window", () => {
    expect(canInitiate(BASE_WINDOW)).toBe(true);
  });

  it("allows exactly the 20-hour boundary, refuses past it", () => {
    expect(canInitiate({ ...BASE_WINDOW, lastUserMessageAt: hoursAgo(20) })).toBe(true);
    expect(canInitiate({ ...BASE_WINDOW, lastUserMessageAt: hoursAgo(20.1) })).toBe(false);
  });

  it("refuses without a user message", () => {
    expect(canInitiate({ ...BASE_WINDOW, lastUserMessageAt: null })).toBe(false);
  });

  it("never interrupts an active exchange", () => {
    expect(
      canInitiate({ ...BASE_WINDOW, lastMessageAt: new Date(NOW.getTime() - 10 * 60_000) }),
    ).toBe(false);
  });

  it("keeps a minimum gap and a daily cap", () => {
    expect(canInitiate({ ...BASE_WINDOW, lastSentAt: hoursAgo(1) })).toBe(false);
    expect(canInitiate({ ...BASE_WINDOW, lastSentAt: hoursAgo(4) })).toBe(true);
    expect(canInitiate({ ...BASE_WINDOW, sentToday: 3 })).toBe(false);
  });

  it("honours overrides from bot_config", () => {
    expect(canInitiate({ ...BASE_WINDOW, windowHours: 1 })).toBe(false);
    expect(canInitiate({ ...BASE_WINDOW, quietMinutes: 10 })).toBe(true);
    expect(canInitiate({ ...BASE_WINDOW, dailyMax: 0 })).toBe(false);
  });
});

const TEMPLATES = {
  absence: ["يا {name}، وينك؟", "يا {name}، ما سمعتش خبرك."],
  topic: ["يا {name}، نتفكر «{topic}».", "يا {name}، نعاودو {topic}؟"],
  task: ["يا {name}، {task} مازالت مفتوحة."],
};

describe("composeInitiative", () => {
  it("prefers an open task, then the last topic, then absence", () => {
    const withTask = composeInitiative({
      name: "محمد",
      topic: "الفاتورة",
      task: "خلّص الفاتورة",
      templates: TEMPLATES,
      seed: 0,
    });
    expect(withTask?.template).toBe("task:0");
    expect(withTask?.text).toContain("خلّص الفاتورة");

    const withTopic = composeInitiative({
      name: "محمد",
      topic: "الفاتورة",
      templates: TEMPLATES,
      seed: 0,
    });
    expect(withTopic?.template).toBe("topic:0");
    expect(withTopic?.text).toContain("الفاتورة");

    const absence = composeInitiative({
      name: "محمد",
      templates: TEMPLATES,
      seed: 1,
    });
    expect(absence?.template).toBe("absence:1");
  });

  it("never repeats the last exact template when the pool has alternatives", () => {
    const next = composeInitiative({
      name: "محمد",
      templates: TEMPLATES,
      seed: 0,
      lastTemplate: "absence:0",
    });
    expect(next?.template).toBe("absence:1");
  });

  it("truncates a long topic and fills the name", () => {
    const longTopic = "حاجة طويلة برشا ".repeat(20);
    const composed = composeInitiative({
      name: "محمد",
      topic: longTopic,
      templates: TEMPLATES,
      seed: 0,
    });
    expect(composed?.text).toContain("محمد");
    expect(composed?.text).toContain("…");
    expect(composed!.text.length).toBeLessThan(longTopic.length + 40);
  });

  it("returns null when every pool is empty", () => {
    expect(
      composeInitiative({
        name: "محمد",
        templates: { absence: [], topic: [], task: [] },
        seed: 0,
      }),
    ).toBeNull();
  });
});
