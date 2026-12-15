import { describe, expect, it, vi } from "vitest";

import {
  cleanFollowUpLabel,
  composeCheckIn,
  createFollowUpExecutor,
  estimateNextDelayMs,
  FOLLOW_UP_MAX_CYCLES,
  FOLLOW_UP_NORMAL_DELAY_MS,
  FOLLOW_UP_QUICK_DELAY_MS,
  FOLLOW_UP_SLOW_DELAY_MS,
  parseFollowUpTarget,
  type FollowUpContext,
  type FollowUpNextJob,
  type FollowUpTargetState,
} from "@/jobs/follow-up";

const NOW = new Date("2026-12-15T10:00:00.000Z");

function setup(overrides: Partial<FollowUpContext> = {}) {
  const sent: Array<{ to: string; text: string }> = [];
  const scheduled: FollowUpNextJob[] = [];
  const context: FollowUpContext = {
    getTargetState: async () => ({ status: "pending" }),
    send: async (message) => {
      sent.push(message);
    },
    scheduleNext: async (input) => {
      scheduled.push(input);
      return { scheduled: true };
    },
    now: () => NOW,
    ...overrides,
  };
  return { executor: createFollowUpExecutor(context), sent, scheduled };
}

function job(payload: Record<string, unknown> = {}) {
  return {
    kind: "follow_up",
    payload: {
      user_id: "user-1",
      phone: "+21628287799",
      target: { kind: "job", id: "abc123" },
      label: "بناء الصفحة",
      cycle: 1,
      ...payload,
    },
  };
}

describe("estimateNextDelayMs", () => {
  it("shortens the wait when something moved", () => {
    expect(estimateNextDelayMs("some", 1)).toBe(FOLLOW_UP_QUICK_DELAY_MS);
    expect(FOLLOW_UP_QUICK_DELAY_MS).toBe(3 * 60_000);
  });

  it("keeps the middle wait when nothing was observed", () => {
    expect(estimateNextDelayMs("none", 1)).toBe(FOLLOW_UP_NORMAL_DELAY_MS);
    expect(FOLLOW_UP_NORMAL_DELAY_MS).toBe(7 * 60_000);
  });

  it("slows down when stuck or after several cycles", () => {
    expect(estimateNextDelayMs("stuck", 1)).toBe(FOLLOW_UP_SLOW_DELAY_MS);
    expect(estimateNextDelayMs("none", 5)).toBe(FOLLOW_UP_SLOW_DELAY_MS);
    expect(FOLLOW_UP_SLOW_DELAY_MS).toBe(15 * 60_000);
  });

  it("clamps a nonsensical cycle instead of returning NaN", () => {
    expect(estimateNextDelayMs("none", Number.NaN)).toBe(FOLLOW_UP_NORMAL_DELAY_MS);
    expect(estimateNextDelayMs("some", -4)).toBe(FOLLOW_UP_QUICK_DELAY_MS);
  });
});

describe("target and label hygiene", () => {
  it("accepts only the known target shapes", () => {
    expect(parseFollowUpTarget({ kind: "job", id: "abc123" })).toEqual({
      kind: "job",
      id: "abc123",
    });
    expect(parseFollowUpTarget({ kind: "commitment", id: "uuid-1" })).not.toBeNull();
    expect(parseFollowUpTarget({ kind: "other", id: "abc123" })).toBeNull();
    expect(parseFollowUpTarget({ kind: "job", id: "" })).toBeNull();
    expect(parseFollowUpTarget({ kind: "job", id: "a b" })).toBeNull();
    expect(parseFollowUpTarget(null)).toBeNull();
  });

  it("flattens and caps the label", () => {
    expect(cleanFollowUpLabel("  بناء\n\nالصفحة  ")).toBe("بناء الصفحة");
    expect(cleanFollowUpLabel("")).toBe("المهمة");
    expect(Array.from(cleanFollowUpLabel("x".repeat(500))).length).toBe(60);
  });
});

describe("follow-up executor", () => {
  it("delivers the result when the task is done, then stops", async () => {
    const { executor, sent, scheduled } = setup({
      getTargetState: async () => ({ status: "done", result: "https://my.sahbi.tn/cloud/s/abc" }),
    });

    await executor.execute(job());

    expect(sent).toHaveLength(1);
    expect(sent[0]?.text).toContain("كملت");
    expect(sent[0]?.text).toContain("https://my.sahbi.tn/cloud/s/abc");
    expect(scheduled).toHaveLength(0);
  });

  it("says a plain done without a result", async () => {
    const { executor, sent } = setup({ getTargetState: async () => ({ status: "done" }) });

    await executor.execute(job());

    expect(sent[0]?.text).toBe("✅ بناء الصفحة كملت.");
  });

  it("reports a failure or a cancellation honestly, without rescheduling", async () => {
    const failed = setup({
      getTargetState: async () => ({ status: "failed", reason: "timeout" }),
    });
    await failed.executor.execute(job());
    expect(failed.sent[0]?.text).toContain("ما نجحتش");
    expect(failed.sent[0]?.text).toContain("timeout");
    expect(failed.scheduled).toHaveLength(0);

    const cancelled = setup({ getTargetState: async () => ({ status: "cancelled" }) });
    await cancelled.executor.execute(job());
    expect(cancelled.sent[0]?.text).toContain("توقفت");
    expect(cancelled.scheduled).toHaveLength(0);
  });

  it("admits when there is no real tracking instead of inventing a deadline", async () => {
    const { executor, sent, scheduled } = setup({
      getTargetState: async () => ({ status: "untrackable" }),
    });

    await executor.execute(job());

    expect(sent[0]?.text).toContain("ما عنديش تتبّع حقيقي");
    expect(sent[0]?.text).toContain("بلا ما نخمّن");
    expect(scheduled).toHaveLength(0);
  });

  it("queues the next cycle and reassures while pending", async () => {
    const { executor, sent, scheduled } = setup({
      getTargetState: async () => ({ status: "pending", progress: "none" }),
    });

    await executor.execute(job());

    expect(scheduled).toHaveLength(1);
    expect(scheduled[0]).toMatchObject({
      userId: "user-1",
      phone: "+21628287799",
      target: { kind: "job", id: "abc123" },
      nextCycle: 2,
      progress: "none",
    });
    expect(scheduled[0]?.runAt).toBe(new Date(NOW.getTime() + FOLLOW_UP_NORMAL_DELAY_MS).toISOString());
    expect(sent[0]?.text).toContain("نتفقّدها مرة أخرى");
  });

  it("re-estimates the wait from real progress", async () => {
    const { executor, scheduled } = setup({
      getTargetState: async () => ({ status: "pending", progress: "some" }),
    });

    await executor.execute(job({ cycle: 2 }));

    expect(scheduled[0]?.nextCycle).toBe(3);
    expect(scheduled[0]?.runAt).toBe(new Date(NOW.getTime() + FOLLOW_UP_QUICK_DELAY_MS).toISOString());
  });

  it("does not promise a check-in when the next cycle cannot be queued", async () => {
    const { executor, sent } = setup({
      getTargetState: async () => ({ status: "pending" }),
      scheduleNext: async () => ({ scheduled: false, reason: "no_scheduler" }),
    });

    await executor.execute(job());

    expect(sent[0]?.text).toContain("ما عنديش جدولة تفقّد");
    expect(sent[0]?.text).not.toContain("مرة أخرى");
  });

  it("stops after the cycle cap with one final honest line", async () => {
    const { executor, sent, scheduled } = setup({
      getTargetState: async () => ({ status: "pending" }),
    });

    await executor.execute(job({ cycle: FOLLOW_UP_MAX_CYCLES }));

    expect(scheduled).toHaveLength(0);
    expect(sent[0]?.text).toContain("ما كملتش بعد كل هاذي المتابعة");
  });

  it("rejects a foreign kind or an unusable payload", async () => {
    const { executor } = setup();

    await expect(executor.execute({ kind: "background_task", payload: {} })).rejects.toThrow(
      "Unsupported follow-up job kind",
    );
    await expect(executor.execute(job({ phone: "" }))).rejects.toThrow("Invalid follow_up payload");
    await expect(executor.execute(job({ target: { kind: "job", id: "" } }))).rejects.toThrow(
      "Invalid follow_up payload",
    );
  });

  it("never sends a scheduled-wording message when scheduling is unavailable", () => {
    expect(composeCheckIn({ label: "المهمة", scheduled: true })).toContain("مرة أخرى");
    expect(composeCheckIn({ label: "المهمة", scheduled: false })).not.toContain("مرة أخرى");
  });

  it("does not touch the sender when the state lookup throws", async () => {
    const send = vi.fn(async () => {});
    const { executor } = setup({
      getTargetState: async (): Promise<FollowUpTargetState> => {
        throw new Error("db down");
      },
      send,
    });

    await expect(executor.execute(job())).rejects.toThrow("db down");
    expect(send).not.toHaveBeenCalled();
  });
});
