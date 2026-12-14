import { describe, expect, it } from "vitest";

import { CREDIT_PACKS } from "@/lib/contracts/plans";

import {
  CheckoutError,
  parseCheckoutItem,
  resolveCheckoutItem,
} from "../catalog";

const FREE_NEW = { currentPlan: "free" as const, hasPaidBefore: false };
const FREE_RETURNING = { currentPlan: "free" as const, hasPaidBefore: true };

describe("checkout catalogue", () => {
  it("charges the first-month price once, then the regular one", () => {
    const first = resolveCheckoutItem(
      { kind: "plan", plan: "pro", period: "monthly" },
      FREE_NEW,
    );
    expect(first.amountTnd).toBe(49);
    expect(first.firstMonth).toBe(true);

    const next = resolveCheckoutItem(
      { kind: "plan", plan: "pro", period: "monthly" },
      FREE_RETURNING,
    );
    expect(next.amountTnd).toBe(70);
    expect(next.firstMonth).toBe(false);
  });

  it("keeps the yearly and Studio Pro prices", () => {
    expect(
      resolveCheckoutItem({ kind: "plan", plan: "pro", period: "yearly" }, FREE_NEW).amountTnd,
    ).toBe(700);
    expect(
      resolveCheckoutItem({ kind: "plan", plan: "studio-pro", period: "monthly" }, FREE_NEW)
        .amountTnd,
    ).toBe(100);
    expect(
      resolveCheckoutItem({ kind: "plan", plan: "studio-pro", period: "yearly" }, FREE_NEW)
        .amountTnd,
    ).toBe(1400);
  });

  it("refuses a downgrade from Studio Pro to Pro but allows a renewal", () => {
    expect(() =>
      resolveCheckoutItem(
        { kind: "plan", plan: "pro", period: "monthly" },
        { currentPlan: "studio-pro", hasPaidBefore: true },
      ),
    ).toThrow(CheckoutError);

    const renewal = resolveCheckoutItem(
      { kind: "plan", plan: "pro", period: "monthly" },
      { currentPlan: "pro", hasPaidBefore: true },
    );
    expect(renewal.amountTnd).toBe(70);
  });

  it("resolves packs from the catalogue and never trusts a client price", () => {
    const pack = CREDIT_PACKS[0]!;
    const resolved = resolveCheckoutItem({ kind: "pack", packId: pack.id }, FREE_NEW);
    expect(resolved.amountTnd).toBe(pack.priceTnd);
    expect(resolved.credits).toBe(pack.credits);
    expect(CREDIT_PACKS.every((item) => item.priceTnd <= 10)).toBe(true);
    expect(() =>
      resolveCheckoutItem({ kind: "pack", packId: "does-not-exist" }, FREE_NEW),
    ).toThrow(CheckoutError);
  });

  it("parses only well-formed items", () => {
    expect(parseCheckoutItem({ kind: "plan", plan: "pro", period: "monthly" })).toEqual({
      kind: "plan",
      plan: "pro",
      period: "monthly",
    });
    expect(parseCheckoutItem({ kind: "pack", packId: "plus" })).toEqual({
      kind: "pack",
      packId: "plus",
    });
    expect(parseCheckoutItem({ kind: "plan", plan: "free", period: "monthly" })).toBeNull();
    expect(parseCheckoutItem({ kind: "plan", plan: "pro", period: "weekly" })).toBeNull();
    expect(parseCheckoutItem({ kind: "pack" })).toBeNull();
    expect(parseCheckoutItem(null)).toBeNull();
  });
});
