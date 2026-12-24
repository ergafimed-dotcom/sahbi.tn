import { describe, expect, it } from "vitest";

import { zonedTimeToUtc } from "@/lib/date";
import {
  describeRecurrence,
  nextOccurrence,
  nextOccurrenceDetail,
  normalizeRecurrenceRule,
  prepareRuleForCreation,
  type RecurrenceRule,
} from "@/jobs/recurrence";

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

describe("recurrence rules", () => {
  it("clamps intervals to at least 5 minutes", () => {
    const rule = normalizeRecurrenceRule({ type: "interval", minutes: 1 });
    expect(rule).toEqual({ type: "interval", minutes: 5 });
    expect(() => normalizeRecurrenceRule({ type: "nope" })).toThrow();
  });

  it("resolves daily at a wall-clock time (today if ahead, tomorrow otherwise)", () => {
    const rule: RecurrenceRule = { type: "daily", hour: 15, minute: 0, everyDays: 1 };
    expect(localText(nextOccurrence(rule, NOW))).toBe("2026-12-10 15:00");
    expect(localText(nextOccurrence(rule, new Date(NOW.getTime() + 3_600_000)))).toBe(
      "2026-12-11 15:00",
    );
  });

  it("keeps the phase for every N days using the creation anchor", () => {
    const prepared = prepareRuleForCreation(
      { type: "daily", hour: 9, minute: 0, everyDays: 3 },
      NOW,
    );
    expect(prepared).toMatchObject({ anchorDate: "2026-12-10" });
    expect(localText(nextOccurrence(prepared, NOW))).toBe("2026-12-13 09:00");
    expect(
      localText(nextOccurrence(prepared, zonedTimeToUtc({ year: 2026, month: 12, day: 13, hour: 9, minute: 5 }))),
    ).toBe("2026-12-16 09:00");
  });

  it("resolves weekly weekdays", () => {
    expect(
      localText(
        nextOccurrence({ type: "weekly", weekdays: [5], hour: 8, minute: 0, everyWeeks: 1 }, NOW),
      ),
    ).toBe("2026-12-11 08:00");
    expect(
      localText(
        nextOccurrence({ type: "weekly", weekdays: [1], hour: 8, minute: 0, everyWeeks: 1 }, NOW),
      ),
    ).toBe("2026-12-14 08:00");
  });

  it("resolves daily multiple times", () => {
    const rule: RecurrenceRule = {
      type: "daily_times",
      times: [
        { hour: 8, minute: 0 },
        { hour: 20, minute: 0 },
      ],
    };
    expect(localText(nextOccurrence(rule, NOW))).toBe("2026-12-10 20:00");
    expect(
      localText(nextOccurrence(rule, zonedTimeToUtc({ year: 2026, month: 12, day: 10, hour: 20, minute: 30 }))),
    ).toBe("2026-12-11 08:00");
  });

  it("anchors intervals without drift", () => {
    const anchor = NOW.toISOString();
    const rule: RecurrenceRule = { type: "interval", minutes: 10, anchor };
    expect(nextOccurrence(rule, NOW).getTime()).toBe(NOW.getTime() + 10 * 60_000);
    expect(nextOccurrence(rule, new Date(NOW.getTime() + 25 * 60_000)).getTime()).toBe(
      NOW.getTime() + 30 * 60_000,
    );
  });

  it("computes the next prayer occurrence with a label", () => {
    const afternoon = zonedTimeToUtc({ year: 2026, month: 12, day: 24, hour: 10, minute: 0 });
    const detail = nextOccurrenceDetail(
      { type: "prayer", city: "tunis", prayers: ["dhuhr"] },
      afternoon,
    );
    expect(detail.prayer).toBe("dhuhr");
    expect(detail.label).toContain("الظهر");
    expect(localText(detail.at)).toBe("2026-12-24 12:19");
  });

  it("describes schedules in derja", () => {
    expect(describeRecurrence({ type: "daily", hour: 10, minute: 0, everyDays: 1 })).toBe(
      "كل يوم الساعة 10:00",
    );
    expect(describeRecurrence({ type: "daily", hour: 9, minute: 0, everyDays: 3 })).toBe(
      "كل 3 أيام الساعة 09:00",
    );
    expect(describeRecurrence({ type: "weekly", weekdays: [5], hour: 8, minute: 0, everyWeeks: 1 })).toBe(
      "كل الجمعة الساعة 08:00",
    );
    expect(describeRecurrence({ type: "interval", minutes: 10 })).toBe("كل 10 دقيقة");
    expect(describeRecurrence({ type: "interval", minutes: 60 })).toBe("كل ساعة");
    expect(describeRecurrence({ type: "interval", minutes: 120 })).toBe("كل ساعتين");
    expect(describeRecurrence({ type: "prayer", city: "tunis" })).toBe(
      "أوقات الصلاة الخمس (تونس)",
    );
  });
});
