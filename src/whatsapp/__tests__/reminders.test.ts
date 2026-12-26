import { describe, expect, it } from "vitest";

import { zonedTimeToUtc } from "@/lib/date";
import {
  DEFAULT_REMINDER_TITLE,
  formatReminderTime,
  missingClockHint,
  parseReminderRequest,
  wantsWakeAlarm,
} from "@/whatsapp/reminders";

// Fixed instant, independent of the machine running the tests: 14:00 in
// Tunisia (Africa/Tunis).
const NOW = zonedTimeToUtc({ year: 2026, month: 12, day: 10, hour: 14, minute: 0 });

describe("parseReminderRequest", () => {
  it("resolves a relative duration", () => {
    const parsed = parseReminderRequest("فكرني بعد 5 دقائق", NOW);
    expect(parsed?.dueAt?.getTime()).toBe(NOW.getTime() + 5 * 60_000);
    expect(parsed?.title).toBe(DEFAULT_REMINDER_TITLE);
  });

  it("accepts a duration without a preposition and drops fillers", () => {
    const parsed = parseReminderRequest("تنجم تفكرني 5 دقائق اخرى؟", NOW);
    expect(parsed?.dueAt?.getTime()).toBe(NOW.getTime() + 5 * 60_000);
    expect(parsed?.title).toBe(DEFAULT_REMINDER_TITLE);
  });

  it("resolves tomorrow at a clock time and keeps the subject", () => {
    const parsed = parseReminderRequest("ذكرني غدوة الساعة 9:30 بموعد الطبيب", NOW);
    expect(parsed?.dueAt).toEqual(
      zonedTimeToUtc({ year: 2026, month: 12, day: 11, hour: 9, minute: 30 }),
    );
    expect(parsed?.title).toContain("موعد الطبيب");
  });

  it("understands French", () => {
    const parsed = parseReminderRequest("rappel dans 2 heures", NOW);
    expect(parsed?.dueAt?.getTime()).toBe(NOW.getTime() + 2 * 3_600_000);
  });

  it("understands English and keeps the subject", () => {
    const parsed = parseReminderRequest("remind me in 10 minutes to call mom", NOW);
    expect(parsed?.dueAt?.getTime()).toBe(NOW.getTime() + 10 * 60_000);
    expect(parsed?.title).toContain("call mom");
  });

  it("uses the next occurrence when the clock time already passed", () => {
    const parsed = parseReminderRequest("فكرني الساعة 9", NOW);
    expect(parsed?.dueAt).toEqual(
      zonedTimeToUtc({ year: 2026, month: 12, day: 11, hour: 9, minute: 0 }),
    );
  });

  it("keeps today when the clock time is still ahead", () => {
    const parsed = parseReminderRequest("فكرني الساعة 14:30", NOW);
    expect(parsed?.dueAt).toEqual(
      zonedTimeToUtc({ year: 2026, month: 12, day: 10, hour: 14, minute: 30 }),
    );
  });

  it("accepts the noun form only when a time is present", () => {
    expect(parseReminderRequest("تذكير بعد 10 دقائق", NOW)?.dueAt?.getTime()).toBe(
      NOW.getTime() + 10 * 60_000,
    );
    expect(parseReminderRequest("علاش ما نجمش نعمل تذكير؟", NOW)).toBeNull();
  });

  it("asks for a time when the reminder has none", () => {
    const parsed = parseReminderRequest("فكرني في موضوع الرصيد", NOW);
    expect(parsed).not.toBeNull();
    expect(parsed?.dueAt).toBeNull();
    expect(parsed?.title).toContain("موضوع الرصيد");
  });

  it("ignores ordinary chat", () => {
    expect(parseReminderRequest("شبيك تحكي وحدك؟", NOW)).toBeNull();
    expect(parseReminderRequest("اما كود؟", NOW)).toBeNull();
  });

  it("understands French wake-up and alarm wording", () => {
    const wake = parseReminderRequest("réveille-moi demain à 7h", NOW);
    expect(wake?.dueAt).toEqual(
      zonedTimeToUtc({ year: 2026, month: 12, day: 11, hour: 7, minute: 0 }),
    );
    expect(wake?.title).toBe(DEFAULT_REMINDER_TITLE);

    const noun = parseReminderRequest("réveil à 7h", NOW);
    expect(noun?.dueAt).toEqual(
      zonedTimeToUtc({ year: 2026, month: 12, day: 11, hour: 7, minute: 0 }),
    );
    expect(noun?.title).toBe(DEFAULT_REMINDER_TITLE);

    const alarm = parseReminderRequest("alarme à 6h30", NOW);
    expect(alarm?.dueAt).toEqual(
      zonedTimeToUtc({ year: 2026, month: 12, day: 11, hour: 6, minute: 30 }),
    );
  });

  it("understands the Arabic alarm word only with a time", () => {
    const parsed = parseReminderRequest("منبه الساعة 7", NOW);
    expect(parsed?.dueAt).toEqual(
      zonedTimeToUtc({ year: 2026, month: 12, day: 11, hour: 7, minute: 0 }),
    );
    expect(parsed?.title).toBe(DEFAULT_REMINDER_TITLE);

    // Chat about an alarm clock is not a reminder request.
    expect(parseReminderRequest("عندي منبه جديد", NOW)).toBeNull();
    expect(parseReminderRequest("j'ai cassé mon réveil", NOW)).toBeNull();

    // Imperative wake-up with no time still asks for the time.
    const noTime = parseReminderRequest("réveille-moi", NOW);
    expect(noTime).not.toBeNull();
    expect(noTime?.dueAt).toBeNull();
  });

  it("flags wake-up/alarm wording so the reply can clarify it is a WhatsApp message", () => {
    expect(wantsWakeAlarm("réveille-moi demain à 7h")).toBe(true);
    expect(wantsWakeAlarm("réveil à 7h")).toBe(true);
    expect(wantsWakeAlarm("alarme à 6h")).toBe(true);
    expect(wantsWakeAlarm("منبه الساعة 7")).toBe(true);
    expect(wantsWakeAlarm("rappel dans 2 heures")).toBe(false);
    expect(wantsWakeAlarm("فكرني بعد 5 دقائق")).toBe(false);
  });
});

describe("formatReminderTime", () => {
  it("formats the local day and time", () => {
    expect(
      formatReminderTime(
        zonedTimeToUtc({ year: 2026, month: 12, day: 10, hour: 13, minute: 45 }),
      ),
    ).toBe("10/12 الساعة 13:45");
  });
});

describe("missingClockHint", () => {
  it("spots a named day without an hour", () => {
    expect(missingClockHint("فكرني غدوة")).toBe("tomorrow");
    expect(missingClockHint("rappel demain")).toBe("tomorrow");
    expect(missingClockHint("ذكرني اليوم بموعد الطبيب")).toBe("today");
  });

  it("stays quiet when a time is already present", () => {
    expect(missingClockHint("فكرني غدوة الساعة 9")).toBeNull();
    expect(missingClockHint("فكرني بعد 5 دقائق")).toBeNull();
  });

  it("stays quiet for a dayless reminder", () => {
    expect(missingClockHint("فكرني في موضوع الرصيد")).toBeNull();
  });
});
