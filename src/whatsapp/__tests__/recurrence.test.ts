import { describe, expect, it } from "vitest";

import { zonedTimeToUtc } from "@/lib/date";
import { extractClockTimes, parseRecurrenceRequest } from "@/whatsapp/recurrence";

// Thursday 10 December 2026, 14:00 in Tunisia.
const NOW = zonedTimeToUtc({ year: 2026, month: 12, day: 10, hour: 14, minute: 0 });

function localText(date: Date): string {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Tunis",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const parts = Object.fromEntries(
    formatter.formatToParts(date).map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}

describe("extractClockTimes", () => {
  it("reads single, French and list clock times", () => {
    expect(extractClockTimes("فكرني كل يوم الساعة 10")).toEqual([{ hour: 10, minute: 0 }]);
    expect(extractClockTimes("rappel chaque jour à 8h30")).toEqual([{ hour: 8, minute: 30 }]);
    expect(extractClockTimes("فكرني كل يوم الساعة 8 و 12 و 18")).toEqual([
      { hour: 8, minute: 0 },
      { hour: 12, minute: 0 },
      { hour: 18, minute: 0 },
    ]);
  });
});

describe("parseRecurrenceRequest", () => {
  it("parses a daily routine at a clock time", () => {
    const parsed = parseRecurrenceRequest("فكرني كل يوم الساعة 10 بقراءة كتاب", NOW);
    expect(parsed?.kind).toBe("schedule");
    if (parsed?.kind !== "schedule") return;
    expect(parsed.rule).toMatchObject({ type: "daily", hour: 10, minute: 0, everyDays: 1 });
    expect(parsed.firstRunAt.getTime()).toBe(
      zonedTimeToUtc({ year: 2026, month: 12, day: 11, hour: 10, minute: 0 }).getTime(),
    );
    expect(parsed.title).toContain("قراءة كتاب");
    expect(parsed.description).toBe("كل يوم الساعة 10:00");
  });

  it("parses every N days", () => {
    const parsed = parseRecurrenceRequest(
      "ذكرني كل 3 أيام الساعة 9 نمشي للمكتبة",
      NOW,
    );
    expect(parsed?.kind).toBe("schedule");
    if (parsed?.kind !== "schedule") return;
    expect(parsed.rule).toMatchObject({ type: "daily", hour: 9, minute: 0, everyDays: 3 });
    expect(localText(parsed.firstRunAt)).toBe("2026-12-13 09:00");
    expect(parsed.title).toContain("نمشي للمكتبة");
  });

  it("parses minute and hour intervals", () => {
    const minutes = parseRecurrenceRequest("فكرني كل 10 دقائق", NOW);
    expect(minutes?.kind).toBe("schedule");
    if (minutes?.kind !== "schedule") return;
    expect(minutes.rule).toMatchObject({ type: "interval", minutes: 10 });
    expect(minutes.firstRunAt.getTime()).toBe(NOW.getTime() + 10 * 60_000);

    const hours = parseRecurrenceRequest("rappel toutes les 2 heures", NOW);
    expect(hours?.kind).toBe("schedule");
    if (hours?.kind !== "schedule") return;
    expect(hours.rule).toMatchObject({ type: "interval", minutes: 120 });

    const hourly = parseRecurrenceRequest("فكرني كل ساعة", NOW);
    expect(hourly?.kind).toBe("schedule");
    if (hourly?.kind !== "schedule") return;
    expect(hourly.rule).toMatchObject({ type: "interval", minutes: 60 });
  });

  it("parses weekly weekdays", () => {
    const parsed = parseRecurrenceRequest("فكرني كل جمعة الساعة 8", NOW);
    expect(parsed?.kind).toBe("schedule");
    if (parsed?.kind !== "schedule") return;
    expect(parsed.rule).toMatchObject({ type: "weekly", weekdays: [5], hour: 8, minute: 0 });
    expect(localText(parsed.firstRunAt)).toBe("2026-12-11 08:00");
  });

  it("parses several times a day", () => {
    const parsed = parseRecurrenceRequest("فكرني كل يوم الساعة 8 و 12 و 18", NOW);
    expect(parsed?.kind).toBe("schedule");
    if (parsed?.kind !== "schedule") return;
    expect(parsed.rule).toEqual({
      type: "daily_times",
      times: [
        { hour: 8, minute: 0 },
        { hour: 12, minute: 0 },
        { hour: 18, minute: 0 },
      ],
    });
    expect(localText(parsed.firstRunAt)).toBe("2026-12-10 18:00");
  });

  it("parses prayer times with city and defaults to Tunis", () => {
    const prayer = parseRecurrenceRequest("نبهني وقت الصلاة", NOW);
    expect(prayer?.kind).toBe("schedule");
    if (prayer?.kind !== "schedule") return;
    expect(prayer.rule.type).toBe("prayer");
    expect(prayer.description).toContain("أوقات الصلاة");
    expect(prayer.title).toBe("الصلاة");

    const sfax = parseRecurrenceRequest("فكرني كل أذان في صفاقس", NOW);
    expect(sfax?.kind).toBe("schedule");
    if (sfax?.kind !== "schedule") return;
    expect(sfax.rule).toMatchObject({ type: "prayer", city: "sfax" });
    expect(sfax.description).toContain("صفاقس");
  });

  it("asks for a time when the repeat has no hour", () => {
    const parsed = parseRecurrenceRequest("فكرني كل يوم", NOW);
    expect(parsed).toEqual({ kind: "needs_time", title: "تذكير", repeatLabel: "كل يوم" });
  });

  it("defaults morning routines and understands English", () => {
    const morning = parseRecurrenceRequest("فكرني كل صباح", NOW);
    expect(morning?.kind).toBe("schedule");
    if (morning?.kind !== "schedule") return;
    expect(morning.rule).toMatchObject({ type: "daily", hour: 8, minute: 0 });

    const english = parseRecurrenceRequest("remind me every 3 days at 9 to go to the library", NOW);
    expect(english?.kind).toBe("schedule");
    if (english?.kind !== "schedule") return;
    expect(english.rule).toMatchObject({ type: "daily", hour: 9, minute: 0, everyDays: 3 });
    expect(english.title.toLowerCase()).toContain("library");
  });

  it("leaves one-off reminders and ordinary chat to their own paths", () => {
    expect(parseRecurrenceRequest("فكرني بعد 5 دقائق", NOW)).toBeNull();
    expect(parseRecurrenceRequest("فكرني الساعة 9", NOW)).toBeNull();
    expect(parseRecurrenceRequest("شبيك تحكي وحدك؟", NOW)).toBeNull();
    expect(parseRecurrenceRequest("وقتاش الصلاة توة؟", NOW)).toBeNull();
  });
});
