import { describe, expect, it, vi } from "vitest";

import {
  describeAttempts,
  runWithFallback,
  shouldFallback,
  targetsFromPool,
  type AiAttempt,
  type AiTarget,
} from "@/lib/ai/router";
import type { KeyPool } from "@/lib/ai/keys";
import { AppError } from "@/lib/contracts/errors";

const pool: KeyPool = {
  gemini: [
    { alias: "gemini#1", value: "k1" },
    { alias: "gemini#2", value: "k2" },
    { alias: "gemini#3", value: "k3" },
  ],
  roles: { chat: 2, audio: 3 },
  groq: {
    alias: "groq#1",
    apiKey: "g",
    baseUrl: "https://groq.test/v1",
    model: "fast-model",
  },
};

const baseUrl = "https://gemini.test/v1beta/";

describe("targetsFromPool", () => {
  it("orders the role key first, then the pool, then Groq for text", () => {
    const targets = targetsFromPool(pool, "chat", baseUrl);
    expect(targets.map((target) => target.keyAlias)).toEqual([
      "gemini#2",
      "gemini#1",
      "gemini#3",
      "groq#1",
    ]);
    expect(targets[0]).toMatchObject({
      provider: "gemini",
      model: "gemini-3.5-flash-lite",
      baseUrl: "https://gemini.test/v1beta",
    });
    expect(targets[targets.length - 1]).toMatchObject({
      provider: "groq",
      model: "fast-model",
    });
  });

  it("never sends audio or vision to Groq", () => {
    expect(targetsFromPool(pool, "audio", baseUrl).map((t) => t.keyAlias)).toEqual([
      "gemini#3",
      "gemini#1",
      "gemini#2",
    ]);
    expect(
      targetsFromPool(pool, "vision", baseUrl).every((t) => t.provider === "gemini"),
    ).toBe(true);
    expect(targetsFromPool(pool, "audio", baseUrl)[0]?.model).toBe(
      "gemini-3.5-transcribe",
    );
  });
});

describe("shouldFallback", () => {
  it("falls back on quota, server errors and timeouts only", () => {
    expect(
      shouldFallback(
        new AppError("LLM_ERROR", "quota", { retryable: true, context: { status: 429 } }),
      ),
    ).toBe(true);
    expect(shouldFallback(new AppError("LLM_TIMEOUT", "slow", { retryable: true }))).toBe(
      true,
    );
    expect(
      shouldFallback(
        new AppError("LLM_ERROR", "bad", { retryable: false, context: { status: 400 } }),
      ),
    ).toBe(false);
    expect(
      shouldFallback(
        new AppError("LLM_ERROR", "cut", {
          retryable: true,
          context: { reason: "max_tokens" },
        }),
      ),
    ).toBe(false);
    expect(shouldFallback(new Error("boom"))).toBe(false);
  });
});

describe("runWithFallback", () => {
  const targets = targetsFromPool(pool, "chat", baseUrl);

  it("moves to the next key after a quota error", async () => {
    const attempts: AiAttempt[] = [];
    const run = vi.fn(async (target: AiTarget) => {
      if (target.keyAlias === "gemini#2") {
        throw new AppError("LLM_ERROR", "quota", {
          retryable: true,
          context: { status: 429 },
        });
      }
      return target.keyAlias;
    });

    const result = await runWithFallback("chat", run, {
      targets,
      onAttempt: (attempt) => attempts.push(attempt),
    });

    expect(result).toBe("gemini#1");
    expect(run).toHaveBeenCalledTimes(2);
    expect(attempts.map((attempt) => attempt.ok)).toEqual([false, true]);
  });

  it("stops immediately on a non-retryable error", async () => {
    const run = vi.fn(async () => {
      throw new AppError("LLM_ERROR", "bad request", { retryable: false });
    });

    await expect(runWithFallback("chat", run, { targets })).rejects.toThrow("bad request");
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("bounds every attempt with the remaining budget", async () => {
    const budgets: Array<number | undefined> = [];
    await runWithFallback(
      "chat",
      async (_target, budget) => {
        budgets.push(budget.timeoutMs);
        return "ok";
      },
      { targets, maxTotalMs: 100, attemptTimeoutMs: 40 },
    );
    expect(budgets).toEqual([40]);
  });

  it("stops trying once the total budget is spent", async () => {
    const run = vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 15));
      throw new AppError("LLM_ERROR", "quota", { retryable: true });
    });

    await expect(
      runWithFallback("chat", run, { targets, maxTotalMs: 10 }),
    ).rejects.toThrow("quota");
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("fails clearly when no key is configured", async () => {
    await expect(
      runWithFallback("chat", async () => "x", { targets: [] }),
    ).rejects.toThrow(/No AI key/);
  });
});

describe("describeAttempts", () => {
  it("labels the serving target and counts fallbacks", () => {
    const attempts: AiAttempt[] = [
      {
        target: { task: "chat", provider: "gemini", model: "m", keyAlias: "gemini#2" },
        ok: false,
        latencyMs: 5,
      },
      {
        target: { task: "chat", provider: "groq", model: "g", keyAlias: "groq#1" },
        ok: true,
        latencyMs: 7,
      },
    ];
    expect(describeAttempts("WhatsApp fast reply", attempts)).toBe(
      "WhatsApp fast reply · chat/groq/g/groq#1 (+1 fallback)",
    );
  });

  it("keeps the base label when nothing was attempted", () => {
    expect(describeAttempts("base", [])).toBe("base");
  });
});
