import { describe, expect, it } from "vitest";

import {
  CREDIT_PACKS,
  FREE_CREDIT_RULES,
  PLAN_DEFINITIONS,
} from "@/lib/contracts/plans";

import {
  canReplyAtZeroCredits,
  canUseFeature,
  canUseTool,
  featureForTool,
  fillTemplate,
  hasCredits,
  isLowOnCredits,
} from "../policy";

describe("plan policy", () => {
  it("keeps the free core and locks paid features", () => {
    expect(canUseFeature("free", "chat")).toBe(true);
    expect(canUseFeature("free", "reminders")).toBe(true);
    expect(canUseFeature("free", "tasks")).toBe(true);
    // Reading what the user sends is Free, and so are standard images
    // and pages (including small interactive ones).
    expect(canUseFeature("free", "media-read")).toBe(true);
    expect(canUseFeature("free", "image")).toBe(true);
    expect(canUseFeature("free", "page-publish")).toBe(true);
    // HD images, video, deep search, account linking and extra sessions
    // stay paid.
    expect(canUseFeature("free", "image-hd")).toBe(false);
    expect(canUseFeature("free", "video")).toBe(false);
    expect(canUseFeature("free", "deep-search")).toBe(false);
    expect(canUseFeature("free", "account-linking")).toBe(false);
    expect(canUseFeature("free", "extra-session")).toBe(false);
    expect(canUseFeature("pro", "image-hd")).toBe(true);
    expect(canUseFeature("pro", "video")).toBe(true);
    expect(canUseFeature("studio-pro", "deep-search")).toBe(true);
  });

  it("maps gated brain tools", () => {
    expect(featureForTool("sahbi_web_search")).toBe("deep-search");
    expect(featureForTool("sahbi_web_extract")).toBe("deep-search");
    expect(featureForTool("sahbi_app_execute")).toBe("account-linking");
    expect(featureForTool("sahbi_task_create")).toBeNull();
    expect(canUseTool("free", "sahbi_web_search")).toBe(false);
    expect(canUseTool("pro", "sahbi_web_search")).toBe(true);
    expect(canUseTool("free", "sahbi_task_create")).toBe(true);
  });

  it("fills templates and leaves unknown keys", () => {
    expect(
      fillTemplate("+{amount} ({remaining} restants)", { amount: 25, remaining: 3 }),
    ).toBe("+25 (3 restants)");
    expect(fillTemplate("{unknown}", {})).toBe("{unknown}");
  });

  it("keeps the free credit math at exactly 220", () => {
    expect(
      FREE_CREDIT_RULES.welcome +
        FREE_CREDIT_RULES.referral * FREE_CREDIT_RULES.maxReferralRewards,
    ).toBe(FREE_CREDIT_RULES.cap);
  });

  it("carries the agreed prices and the 10 TND pack ceiling", () => {
    expect(PLAN_DEFINITIONS.pro.price).toEqual({
      firstMonthTnd: 49,
      monthlyTnd: 70,
      yearlyTnd: 700,
    });
    expect(PLAN_DEFINITIONS["studio-pro"].price).toEqual({
      firstMonthTnd: 100,
      monthlyTnd: 140,
      yearlyTnd: 1400,
    });
    expect(CREDIT_PACKS.length).toBeGreaterThan(0);
    expect(CREDIT_PACKS.every((pack) => pack.priceTnd <= 10)).toBe(true);
  });

  it("flags a low balance only when positive", () => {
    expect(hasCredits({ plan: "free", credits: 1 })).toBe(true);
    expect(hasCredits({ plan: "free", credits: 0 })).toBe(false);
    expect(isLowOnCredits({ plan: "free", credits: 5 })).toBe(true);
    expect(isLowOnCredits({ plan: "free", credits: 0 })).toBe(false);
    expect(isLowOnCredits({ plan: "free", credits: 50 })).toBe(false);
  });

  it("blocks every reply at zero credits except account deletion", () => {
    expect(canReplyAtZeroCredits("deletion_cancel")).toBe(true);
    expect(canReplyAtZeroCredits("account_delete_request")).toBe(true);
    expect(canReplyAtZeroCredits("account_delete_confirm")).toBe(true);
    expect(canReplyAtZeroCredits("messages_delete_confirm")).toBe(true);
    expect(canReplyAtZeroCredits("remember")).toBe(false);
    expect(canReplyAtZeroCredits("task")).toBe(false);
    expect(canReplyAtZeroCredits(null)).toBe(false);
    expect(canReplyAtZeroCredits(undefined)).toBe(false);
  });
});
