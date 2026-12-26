import { describe, expect, it } from "vitest";

import {
  billingMonthTunis,
  monthStartTunis,
  parseStatusPricing,
  summarizeServiceUsage,
  type ServiceUsageRow,
} from "@/whatsapp/usage";

const NOW = new Date("2026-12-27T10:00:00.000Z");

function delivered(
  id: string,
  category: string | null,
  billable: boolean | null,
  occurredAt = "2026-12-10T10:00:00.000Z",
  status = "delivered",
): ServiceUsageRow {
  return {
    wa_message_id: id,
    status,
    occurred_at: occurredAt,
    raw: category
      ? { pricing: { category, billable, pricing_model: "PMP" } }
      : {},
  };
}

describe("WhatsApp Service usage", () => {
  it("reads Meta's pricing block from a stored status callback", () => {
    expect(
      parseStatusPricing({
        pricing: { category: "SERVICE", billable: true, pricing_model: "PMP" },
      }),
    ).toEqual({ category: "service", billable: true, pricingModel: "PMP" });
    expect(parseStatusPricing({})).toEqual({
      category: null,
      billable: null,
      pricingModel: null,
    });
    expect(parseStatusPricing(null).category).toBeNull();
  });

  it("computes the billing month boundaries in Africa/Tunis (UTC+1)", () => {
    expect(billingMonthTunis(NOW)).toBe("2026-12");
    expect(monthStartTunis(NOW).toISOString()).toBe("2026-11-30T23:00:00.000Z");
    // 00:30 on 1 Dec in Tunis (UTC+1) is already December.
    expect(billingMonthTunis(new Date("2026-11-30T23:30:00.000Z"))).toBe("2026-12");
    expect(billingMonthTunis(new Date("2026-11-30T22:30:00.000Z"))).toBe("2026-11");
  });

  it("counts unique delivered Service messages only, splitting free and billable", () => {
    const usage = summarizeServiceUsage(
      [
        delivered("wamid.1", "service", false),
        // duplicate delivered callback for the same message: count once
        delivered("wamid.1", "service", false),
        delivered("wamid.2", "service", true),
        delivered("wamid.3", "utility", true),
        delivered("wamid.4", "service", false, "2026-12-10T10:00:00.000Z", "sent"),
        delivered("wamid.5", "service", false, "2026-11-30T22:00:00.000Z"),
        delivered("wamid.6", null, null),
      ],
      { now: NOW, limit: 1000, alertThreshold: 900 },
    );

    expect(usage).toMatchObject({
      month: "2026-12",
      serviceDelivered: 2,
      freeService: 1,
      billableService: 1,
      otherCategories: 1,
      unknownCategory: 1,
      limit: 1000,
      remaining: 998,
      nearLimit: false,
      overLimit: false,
    });
  });

  it("flags when the 1000 free allowance is close or exhausted", () => {
    const rows = [
      delivered("wamid.a", "service", false),
      delivered("wamid.b", "service", false),
      delivered("wamid.c", "service", false),
    ];
    const near = summarizeServiceUsage(rows, { now: NOW, limit: 5, alertThreshold: 3 });
    expect(near.nearLimit).toBe(true);
    expect(near.overLimit).toBe(false);
    expect(near.remaining).toBe(2);

    const full = summarizeServiceUsage(
      [...rows, delivered("wamid.d", "service", true), delivered("wamid.e", "service", true)],
      { now: NOW, limit: 5, alertThreshold: 3 },
    );
    expect(full.overLimit).toBe(true);
    expect(full.nearLimit).toBe(false);
    expect(full.billableService).toBe(2);
    expect(full.remaining).toBe(0);
  });
});
