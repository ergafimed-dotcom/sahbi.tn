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
  roles: { chat: 2, audio: 3, code: 3 },
  groq: {
    keys: [{ alias: "groq#1", value: "g" }],
    baseUrl: "https://groq.test/v1",
    models: ["fast-model"],
  },
  openrouter: {
    apiKeys: ["or"],
    baseUrl: "https://openrouter.test/api/v1/",
    freeModels: [{ id: "free-model:free" }],
    paidModels: ["paid-model"],
  },
};

const baseUrl = "https://gemini.test/v1beta/";

describe("targetsFromPool", () => {
  it("puts the fast Groq path first for everyday chat", () => {
    const targets = targetsFromPool(pool, "chat", baseUrl);
    expect(targets.map((target) => target.keyAlias)).toEqual([
      "groq#1",
      "gemini#2",
      "gemini#1",
      "gemini#3",
    ]);
    expect(targets[0]).toMatchObject({
      provider: "groq",
      model: "fast-model",
      baseUrl: "https://groq.test/v1",
    });
  });

  it("routes code to the OpenRouter free model, then the regular one, then Gemini", () => {
    const targets = targetsFromPool(pool, "code", baseUrl);
    expect(targets.map((target) => target.keyAlias)).toEqual([
      "openrouter#free",
      "openrouter#1",
      "gemini#3",
      "gemini#1",
      "gemini#2",
    ]);
    expect(targets[0]).toMatchObject({
      provider: "openrouter",
      model: "free-model:free",
      baseUrl: "https://openrouter.test/api/v1",
    });
    // Code never reaches a small text model.
    expect(targets.some((target) => target.provider === "groq")).toBe(false);
  });

  it("routes deep analysis through OpenRouter before Gemini and Groq", () => {
    expect(targetsFromPool(pool, "complex", baseUrl).map((t) => t.keyAlias)).toEqual([
      "openrouter#free",
      "openrouter#1",
      "gemini#1",
      "gemini#2",
      "gemini#3",
      "groq#1",
    ]);
  });

  it("sends the official site chat straight to Gemini", () => {
    // OpenRouter's free matrix timed out in production and consumed the whole
    // budget before Gemini; the site window now answers with Gemini directly.
    const targets = targetsFromPool(pool, "site_chat", baseUrl);
    expect(targets.length).toBeGreaterThan(0);
    expect(targets.every((target) => target.provider === "gemini")).toBe(true);
    expect(targets.some((target) => target.provider === "openrouter")).toBe(false);
    expect(targets.some((target) => target.provider === "groq")).toBe(false);
  });

  it("skips OpenRouter entirely when it is not configured", () => {
    const withoutOpenRouter: KeyPool = {
      gemini: pool.gemini,
      roles: pool.roles,
      ...(pool.groq ? { groq: pool.groq } : {}),
    };
    expect(
      targetsFromPool(withoutOpenRouter, "code", baseUrl).every(
        (target) => target.provider === "gemini",
      ),
    ).toBe(true);
  });

  it("never sends audio or vision to Groq or OpenRouter", () => {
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

  it("rotates OpenRouter keys: free tier on every key before the paid model", () => {
    const multi: KeyPool = {
      ...pool,
      openrouter: { ...pool.openrouter!, apiKeys: ["or1", "or2"] },
    };
    expect(
      targetsFromPool(multi, "code", baseUrl)
        .slice(0, 4)
        .map((target) => `${target.model}|${target.apiKey}`),
    ).toEqual([
      "free-model:free|or1",
      "free-model:free|or2",
      "paid-model|or1",
      "paid-model|or2",
    ]);
    // Every key is exhausted before Gemini takes over.
    expect(targetsFromPool(multi, "code", baseUrl)[4]?.provider).toBe("gemini");
  });

  it("rotates Groq keys in order, then falls to Gemini", () => {
    const multi: KeyPool = {
      ...pool,
      groq: {
        ...pool.groq!,
        keys: [
          { alias: "groq#1", value: "g1" },
          { alias: "groq#2", value: "g2" },
        ],
      },
    };
    expect(
      targetsFromPool(multi, "chat", baseUrl)
        .slice(0, 3)
        .map((target) => `${target.keyAlias}|${target.apiKey}`),
    ).toEqual(["groq#1|g1", "groq#2|g2", "gemini#2|k2"]);
  });

  it("walks the Groq model chain: every key on a model before the next model", () => {
    const multi: KeyPool = {
      ...pool,
      groq: {
        ...pool.groq!,
        models: ["fast", "strong"],
        keys: [
          { alias: "groq#1", value: "g1" },
          { alias: "groq#2", value: "g2" },
        ],
      },
    };
    expect(
      targetsFromPool(multi, "chat", baseUrl)
        .filter((target) => target.provider === "groq")
        .map((target) => `${target.model}|${target.keyAlias}`),
    ).toEqual(["fast|groq#1", "fast|groq#2", "strong|groq#1", "strong|groq#2"]);
  });

  it("keeps each free model's reasoning fix on every key", () => {
    const multi: KeyPool = {
      ...pool,
      openrouter: {
        ...pool.openrouter!,
        apiKeys: ["or1", "or2"],
        freeModels: [
          { id: "free-one:free" },
          { id: "free-two:free", reasoningEffort: "low" },
        ],
        paidModels: [],
      },
    };
    const targets = targetsFromPool(multi, "complex", baseUrl).filter(
      (target) => target.provider === "openrouter",
    );
    expect(
      targets.map((target) =>
        target.provider === "openrouter"
          ? `${target.model}|${target.keyAlias}|${target.reasoningEffort ?? "-"}`
          : "",
      ),
    ).toEqual([
      "free-one:free|openrouter#free|-",
      "free-one:free|openrouter#free|-",
      "free-two:free|openrouter#free|low",
      "free-two:free|openrouter#free|low",
    ]);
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
  // Key-chain behaviour is provider-agnostic: pin the Gemini chain so the
  // assertions do not depend on the chat provider order.
  const targets = targetsFromPool(pool, "chat", baseUrl).filter(
    (target) => target.provider === "gemini",
  );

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
