import { afterEach, describe, expect, it } from "vitest";

import { rateLimit, resetRateLimiterForTests } from "@/lib/rate-limit";

afterEach(() => {
  resetRateLimiterForTests();
});

describe("rateLimit", () => {
  it("allows up to the limit inside the window", () => {
    const options = { limit: 3, windowMs: 60_000 };
    for (let i = 0; i < 3; i++) {
      const result = rateLimit("ip:1", { ...options, now: 1_000 + i });
      expect(result.allowed).toBe(true);
      expect(result.remaining).toBe(2 - i);
    }
  });

  it("blocks the next hit and reports a retry delay", () => {
    const options = { limit: 2, windowMs: 60_000 };
    rateLimit("ip:1", { ...options, now: 10_000 });
    rateLimit("ip:1", { ...options, now: 20_000 });

    const blocked = rateLimit("ip:1", { ...options, now: 30_000 });
    expect(blocked.allowed).toBe(false);
    expect(blocked.remaining).toBe(0);
    expect(blocked.retryAfterMs).toBe(40_000);
  });

  it("frees the window once the oldest hit expires", () => {
    const options = { limit: 1, windowMs: 1_000 };
    expect(rateLimit("ip:1", { ...options, now: 1_000 }).allowed).toBe(true);
    expect(rateLimit("ip:1", { ...options, now: 1_500 }).allowed).toBe(false);
    expect(rateLimit("ip:1", { ...options, now: 2_001 }).allowed).toBe(true);
  });

  it("keeps separate keys independent", () => {
    const options = { limit: 1, windowMs: 60_000 };
    expect(rateLimit("ip:1", { ...options, now: 1_000 }).allowed).toBe(true);
    expect(rateLimit("ip:2", { ...options, now: 1_000 }).allowed).toBe(true);
    expect(rateLimit("ip:1", { ...options, now: 1_001 }).allowed).toBe(false);
  });
});
