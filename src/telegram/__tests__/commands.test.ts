import { describe, expect, it } from "vitest";

import {
  formatTelegramReminders,
  isTelegramCommand,
  parseTelegramCommand,
  TELEGRAM_REMINDERS_EMPTY_TEXT,
  TELEGRAM_REMINDERS_LIMIT,
} from "@/telegram/commands";

describe("Telegram command parsing", () => {
  it("reads the command regardless of case and @botname suffix", () => {
    expect(parseTelegramCommand("/reminders@SahbiTnBot")).toBe("/reminders");
    expect(parseTelegramCommand("  /HELP extra")).toBe("/help");
    expect(isTelegramCommand("/tasks", "/reminders", "/tasks")).toBe(true);
    expect(isTelegramCommand("reminders", "/reminders")).toBe(false);
    expect(isTelegramCommand("ذكرني غدوة", "/reminders")).toBe(false);
  });
});

describe("Telegram reminders listing", () => {
  // 13:30 UTC = 14:30 in Africa/Tunis (UTC+1 in December).
  const due = new Date("2026-12-27T13:30:00.000Z").toISOString();

  it("returns the empty text when nothing is scheduled", () => {
    expect(formatTelegramReminders({ tasks: [], routines: [] })).toBe(
      TELEGRAM_REMINDERS_EMPTY_TEXT,
    );
  });

  it("formats upcoming reminders and routines in Tunisia time", () => {
    const text = formatTelegramReminders({
      tasks: [{ title: "فاتورة الماء", dueAt: due }],
      routines: [
        {
          title: "قراءة",
          schedule: "كل يوم 07:00",
          nextRunAt: due,
          status: "active",
        },
      ],
    });
    expect(text).toContain("⏰ تذكيراتك الجاية:");
    expect(text).toContain("27/12 الساعة 14:30 — فاتورة الماء");
    expect(text).toContain("🔁 روتيناتك:");
    expect(text).toContain("قراءة — كل يوم 07:00 (الجاية: 27/12 الساعة 14:30)");
  });

  it("marks paused routines and caps long lists", () => {
    const tasks = Array.from({ length: TELEGRAM_REMINDERS_LIMIT + 2 }, (_, index) => ({
      title: `t${index}`,
      dueAt: due,
    }));
    const text = formatTelegramReminders({
      tasks,
      routines: [
        { title: "r", schedule: "كل يوم 08:00", nextRunAt: null, status: "paused" },
      ],
    });
    expect(text).toContain("وزيد 2 تذكير آخر");
    expect(text).toContain("موقّف مؤقتاً");
    expect(text).toContain("t14");
    expect(text).not.toContain("— t15");
  });
});
