import { describe, expect, it } from "vitest";

import { zonedParts, zonedTimeToUtc } from "@/lib/date";
import {
  findCityInText,
  nextPrayerOccurrence,
  PRAYER_NAMES,
  prayerMinutesForDate,
  prayerTimesForDate,
  resolveCity,
  TUNISIA_CITIES,
} from "@/jobs/prayer-times";

const TUNIS = TUNISIA_CITIES[0]!;

function hhmm(date: Date): string {
  const p = zonedParts(date);
  return `${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}`;
}

// Reference values from Aladhan (Muslim World League 18/17) for Tunis.
const EXPECTED_DEC24 = {
  fajr: "05:56",
  dhuhr: "12:19",
  asr: "14:50",
  maghrib: "17:08",
  isha: "18:36",
} as const;

const EXPECTED_JUN21 = {
  fajr: "03:08",
  dhuhr: "12:21",
  asr: "16:13",
  maghrib: "19:42",
  isha: "21:26",
} as const;

function toMinutes(date: Date): number {
  const p = zonedParts(date);
  return p.hour * 60 + p.minute;
}

function expectClose(actual: Date | undefined, expected: string, tolerance = 3): void {
  expect(actual).toBeInstanceOf(Date);
  expect(hhmm(actual!)).toMatch(/^\d{2}:\d{2}$/);
  const [eh, em] = expected.split(":").map(Number);
  expect(Math.abs(toMinutes(actual!) - (eh! * 60 + em!))).toBeLessThanOrEqual(tolerance);
}

describe("prayer times", () => {
  it("matches reference Tunis times in winter and summer", () => {
    const winter = prayerTimesForDate({ year: 2026, month: 12, day: 24 }, TUNIS);
    for (const prayer of PRAYER_NAMES) {
      expectClose(winter[prayer], EXPECTED_DEC24[prayer]);
    }
    const summer = prayerTimesForDate({ year: 2026, month: 6, day: 21 }, TUNIS);
    for (const prayer of PRAYER_NAMES) {
      expectClose(summer[prayer], EXPECTED_JUN21[prayer]);
    }
  });

  it("keeps the five prayers in order", () => {
    const times = prayerTimesForDate({ year: 2026, month: 12, day: 24 }, TUNIS);
    const values = PRAYER_NAMES.map((prayer) => times[prayer]!.getTime());
    expect(values).toEqual([...values].sort((a, b) => a - b));
  });

  it("finds the next prayer strictly after an instant", () => {
    const after = zonedTimeToUtc({ year: 2026, month: 12, day: 24, hour: 10, minute: 0 });
    const next = nextPrayerOccurrence(after, { city: "tunis" });
    expect(next.prayer).toBe("dhuhr");
    expect(hhmm(next.at)).toBe("12:19");
    expect(next.cityLabel).toBe("تونس");

    const afterIsha = zonedTimeToUtc({ year: 2026, month: 12, day: 24, hour: 23, minute: 0 });
    const tomorrow = nextPrayerOccurrence(afterIsha, { city: "tunis" });
    expect(tomorrow.prayer).toBe("fajr");
    expect(tomorrow.at.getTime()).toBeGreaterThan(afterIsha.getTime());
  });

  it("supports a subset of prayers", () => {
    const after = zonedTimeToUtc({ year: 2026, month: 12, day: 24, hour: 6, minute: 0 });
    const next = nextPrayerOccurrence(after, { city: "tunis", prayers: ["maghrib"] });
    expect(next.prayer).toBe("maghrib");
    expect(hhmm(next.at)).toBe("17:08");
  });

  it("resolves Tunisian cities and defaults to Tunis", () => {
    expect(resolveCity("صفاقس").key).toBe("sfax");
    expect(resolveCity("Sousse").key).toBe("sousse");
    expect(resolveCity("unknown")).toBe(TUNIS);
    expect(resolveCity(null)).toBe(TUNIS);
    expect(findCityInText("نبهني وقت الصلاة في صفاقس")?.key).toBe("sfax");
    expect(findCityInText("نبهني وقت الصلاة")).toBeNull();
  });

  it("computes raw local minutes within the day", () => {
    const minutes = prayerMinutesForDate(2026, 12, 24, TUNIS);
    expect(minutes.fajr).toBeGreaterThan(300);
    expect(minutes.isha).toBeLessThan(1200);
  });
});
