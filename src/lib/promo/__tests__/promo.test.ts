import { describe, expect, it } from "vitest";

import {
  activePromo,
  isPromoInfoRequest,
  PROMO_ADMIN_EMAIL,
  PROMO_INFO_HINT,
  promoFooter,
  promoInfoReply,
  shouldShowPromo,
} from "../promo";

const DAY = 24 * 60 * 60 * 1000;
const START = new Date("2026-12-24T10:00:00.000Z");

function fields(overrides: Record<string, string | null> = {}) {
  return {
    text: "إعلام تجريبي",
    detail: "توضيح الإعلام",
    startedAt: START.toISOString(),
    until: new Date(START.getTime() + 7 * DAY).toISOString(),
    ...overrides,
  };
}

describe("activePromo", () => {
  it("returns the announcement while inside its validity window", () => {
    const promo = activePromo(fields(), new Date(START.getTime() + DAY));
    expect(promo?.text).toBe("إعلام تجريبي");
    expect(promo?.detail).toBe("توضيح الإعلام");
    expect(promo?.until).toBe(new Date(START.getTime() + 7 * DAY).toISOString());
  });

  it("is inactive before the start and after the end", () => {
    expect(activePromo(fields(), new Date(START.getTime() - 1000))).toBeNull();
    expect(activePromo(fields(), new Date(START.getTime() + 7 * DAY))).toBeNull();
  });

  it("clamps an over-long expiry to 7 days maximum", () => {
    const promo = activePromo(
      fields({ until: new Date(START.getTime() + 30 * DAY).toISOString() }),
      new Date(START.getTime() + 8 * DAY),
    );
    expect(promo).toBeNull();
  });

  it("ignores empty text or a missing window", () => {
    expect(activePromo(fields({ text: "  " }), START)).toBeNull();
    expect(activePromo(fields({ startedAt: "", until: "" }), START)).toBeNull();
  });
});

describe("promo footer and info reply", () => {
  it("appends the announcement inside parentheses with the reply-1 hint", () => {
    const promo = activePromo(fields(), new Date(START.getTime() + 1000));
    if (!promo) throw new Error("expected active promo");
    const footer = promoFooter(promo);
    expect(footer.startsWith("(")).toBe(true);
    expect(footer.endsWith(")")).toBe(true);
    expect(footer).toContain("إعلام تجريبي");
    expect(footer).toContain(PROMO_INFO_HINT);
  });

  it("recognises only the whole message 1 as the info request", () => {
    expect(isPromoInfoRequest("1")).toBe(true);
    expect(isPromoInfoRequest(" ١ ")).toBe(true);
    expect(isPromoInfoRequest("1.")).toBe(true);
    expect(isPromoInfoRequest("10")).toBe(false);
    expect(isPromoInfoRequest("عندي 1 سؤال")).toBe(false);
  });

  it("replies with the announcement, its detail and the admin email", () => {
    const promo = activePromo(fields(), new Date(START.getTime() + 1000));
    if (!promo) throw new Error("expected active promo");
    const reply = promoInfoReply(promo);
    expect(reply).toContain("إعلام تجريبي");
    expect(reply).toContain("توضيح الإعلام");
    expect(reply).toContain(PROMO_ADMIN_EMAIL);
  });
});

describe("shouldShowPromo", () => {
  const now = START.getTime();

  it("shows when never shown or the stored value is invalid", () => {
    expect(shouldShowPromo(null, now)).toBe(true);
    expect(shouldShowPromo("not-a-date", now)).toBe(true);
  });

  it("respects the 24-hour cooldown per user", () => {
    const oneHourAgo = new Date(now - 60 * 60 * 1000).toISOString();
    const exactlyOneDayAgo = new Date(now - DAY).toISOString();
    expect(shouldShowPromo(oneHourAgo, now)).toBe(false);
    expect(shouldShowPromo(exactlyOneDayAgo, now)).toBe(true);
  });
});
