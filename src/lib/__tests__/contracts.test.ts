import { describe, expect, it } from "vitest";

import { AppError, isAppError, toAppError } from "@/lib/contracts/errors";
import {
  DEFAULT_PLAN_LIMITS,
  HISTORY_WINDOW,
  PLANS,
  PRO_FAIR_USE_WARNING_THRESHOLD,
  isPlan,
} from "@/lib/contracts/domain";
import { GEMINI_MODELS, modelForPlan } from "@/lib/contracts/gemini";

describe("AppError", () => {
  it("exposes a safe JSON shape without context or stack", () => {
    const error = new AppError("RATE_LIMITED", "Daily limit reached", {
      retryable: true,
      context: { userId: "u-1", token: "secret" },
    });

    const safe = error.toSafeJSON();
    expect(safe).toEqual({
      code: "RATE_LIMITED",
      message: "Daily limit reached",
      retryable: true,
    });
    expect(Object.keys(safe).sort()).toEqual(["code", "message", "retryable"]);
    expect(JSON.stringify(safe)).not.toContain("secret");
  });

  it("defaults retryable to false and context to an empty object", () => {
    const error = new AppError("UNKNOWN", "boom");
    expect(error.name).toBe("AppError");
    expect(error.retryable).toBe(false);
    expect(error.context).toEqual({});
    expect(error.toSafeJSON()).toEqual({ code: "UNKNOWN", message: "boom", retryable: false });
  });

  it("is recognized by isAppError and preserved by toAppError", () => {
    const error = new AppError("LLM_TIMEOUT", "timed out");
    expect(isAppError(error)).toBe(true);
    expect(toAppError(error)).toBe(error);
    expect(isAppError(new Error("plain"))).toBe(false);
  });

  it("wraps unknown values with a fallback code", () => {
    const wrapped = toAppError("bad payload", "MALFORMED_PAYLOAD");
    expect(wrapped).toBeInstanceOf(AppError);
    expect(wrapped.code).toBe("MALFORMED_PAYLOAD");
    expect(wrapped.message).toBe("bad payload");
  });
});

describe("plans", () => {
  it("validates plan values", () => {
    expect(PLANS).toEqual(["free", "pro"]);
    expect(isPlan("free")).toBe(true);
    expect(isPlan("pro")).toBe(true);
    expect(isPlan("enterprise")).toBe(false);
    expect(isPlan(42)).toBe(false);
    expect(isPlan(null)).toBe(false);
    expect(isPlan(undefined)).toBe(false);
  });
});

describe("Gemini model routing", () => {
  it("maps each plan to a configured model", () => {
    expect(GEMINI_MODELS.free).toBe("gemini-3.5-flash-lite");
    expect(GEMINI_MODELS.pro).toBe("gemini-3.5-flash");
    expect(modelForPlan("free")).toBe(GEMINI_MODELS.free);
    expect(modelForPlan("pro")).toBe(GEMINI_MODELS.pro);
  });
});

describe("history window", () => {
  it("is a positive number of previous messages", () => {
    expect(HISTORY_WINDOW).toBe(8);
  });
});

describe("plan limits", () => {
  it("matches the CTO-approved caps and the Pro fair-use threshold", () => {
    expect(DEFAULT_PLAN_LIMITS.free).toBe(15);
    expect(DEFAULT_PLAN_LIMITS.pro).toBe(150);
    expect(PRO_FAIR_USE_WARNING_THRESHOLD).toBe(120);
    expect(PRO_FAIR_USE_WARNING_THRESHOLD).toBeLessThan(DEFAULT_PLAN_LIMITS.pro);
  });
});
