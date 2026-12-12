import { describe, expect, it } from "vitest";

import { DEFAULT_TIMEZONE, getUsageDate, zonedParts, zonedTimeToUtc } from "@/lib/date";

describe("getUsageDate", () => {
  it("returns YYYY-MM-DD", () => {
    const date = new Date("2026-06-15T10:30:00Z");
    expect(getUsageDate(date)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(getUsageDate(date)).toBe("2026-06-15");
  });

  it("defaults to Africa/Tunis", () => {
    expect(DEFAULT_TIMEZONE).toBe("Africa/Tunis");
    const date = new Date("2026-06-15T23:30:00Z");
    expect(getUsageDate(date)).toBe(getUsageDate(date, "Africa/Tunis"));
  });

  it("flips at Tunis midnight, not UTC midnight", () => {
    // Africa/Tunis is UTC+1: 22:59:59Z is 23:59:59 local, 23:00:00Z is 00:00 next day.
    const beforeMidnight = new Date("2026-06-15T22:59:59Z");
    const afterMidnight = new Date("2026-06-15T23:00:00Z");

    expect(getUsageDate(beforeMidnight)).toBe("2026-06-15");
    expect(getUsageDate(afterMidnight)).toBe("2026-06-16");

    // The UTC calendar day is still the 15th when Tunis has already flipped.
    expect(afterMidnight.toISOString().slice(0, 10)).toBe("2026-06-15");
    expect(getUsageDate(afterMidnight, "UTC")).toBe("2026-06-15");
  });

  it("flips at UTC midnight when asked for UTC", () => {
    expect(getUsageDate(new Date("2026-06-15T23:59:59Z"), "UTC")).toBe("2026-06-15");
    expect(getUsageDate(new Date("2026-06-16T00:00:00Z"), "UTC")).toBe("2026-06-16");
  });

  it("handles the new year boundary in Tunis", () => {
    // 2025-12-31T23:30:00Z is 2026-01-01T00:30 in Tunis.
    expect(getUsageDate(new Date("2025-12-31T23:30:00Z"))).toBe("2026-01-01");
  });
});

describe("zoned wall-clock conversion", () => {
  it("maps Tunis wall time to the right UTC instant (UTC+1)", () => {
    const instant = zonedTimeToUtc({
      year: 2026,
      month: 12,
      day: 11,
      hour: 9,
      minute: 30,
    });
    expect(instant.toISOString()).toBe("2026-12-11T08:30:00.000Z");
    expect(zonedParts(instant)).toMatchObject({ hour: 9, minute: 30, day: 11 });
  });

  it("handles a DST zone without trusting the server timezone", () => {
    const summer = zonedTimeToUtc(
      { year: 2026, month: 7, day: 1, hour: 12, minute: 0 },
      "Europe/Paris",
    );
    expect(summer.toISOString()).toBe("2026-07-01T10:00:00.000Z");
    const winter = zonedTimeToUtc(
      { year: 2026, month: 12, day: 1, hour: 12, minute: 0 },
      "Europe/Paris",
    );
    expect(winter.toISOString()).toBe("2026-12-01T11:00:00.000Z");
  });
});
