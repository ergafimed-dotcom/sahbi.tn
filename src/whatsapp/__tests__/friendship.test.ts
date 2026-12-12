import { describe, expect, it } from "vitest";

import { friendshipDuration } from "../friendship";

const now = new Date("2026-12-11T12:00:00Z");

describe("friendshipDuration", () => {
  it("counts days and hours exactly", () => {
    expect(friendshipDuration("2026-12-04T05:00:00Z", now)).toBe("7 أيام و 7 سوايع");
  });

  it("falls back to hours and minutes, then minutes", () => {
    expect(friendshipDuration("2026-12-11T08:40:00Z", now)).toBe("3 سوايع و 20 دقيقة");
    expect(friendshipDuration("2026-12-11T11:52:00Z", now)).toBe("8 دقايق");
  });

  it("uses the singular for one unit", () => {
    expect(friendshipDuration("2026-12-10T11:00:00Z", now)).toBe("1 يوم و 1 ساعة");
  });

  it("refuses invalid or future starts", () => {
    expect(friendshipDuration("not a date", now)).toBeNull();
    expect(friendshipDuration("2026-12-12T00:00:00Z", now)).toBeNull();
  });
});
