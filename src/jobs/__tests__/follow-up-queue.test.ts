import { describe, expect, it, vi } from "vitest";

import {
  cancelFollowUpJobs,
  createFollowUpScheduleNext,
  FOLLOW_UP_MAX_TICK_MINUTES,
  FOLLOW_UP_TICK_ENV,
  followUpTickMinutes,
  scheduleFollowUp,
  type FollowUpJobInsert,
} from "@/jobs/follow-up-queue";
import { FOLLOW_UP_FIRST_DELAY_MS, FOLLOW_UP_QUICK_DELAY_MS } from "@/jobs/follow-up";

const NOW = new Date("2026-12-15T10:00:00.000Z");

describe("followUpTickMinutes", () => {
  it("is null when the scheduler is not configured", () => {
    expect(followUpTickMinutes({})).toBeNull();
    expect(followUpTickMinutes({ [FOLLOW_UP_TICK_ENV]: "" })).toBeNull();
    expect(followUpTickMinutes({ [FOLLOW_UP_TICK_ENV]: "   " })).toBeNull();
  });

  it("rejects values that are not a positive number", () => {
    expect(followUpTickMinutes({ [FOLLOW_UP_TICK_ENV]: "0" })).toBeNull();
    expect(followUpTickMinutes({ [FOLLOW_UP_TICK_ENV]: "-5" })).toBeNull();
    expect(followUpTickMinutes({ [FOLLOW_UP_TICK_ENV]: "abc" })).toBeNull();
  });

  it("reads a real interval", () => {
    expect(followUpTickMinutes({ [FOLLOW_UP_TICK_ENV]: "5" })).toBe(5);
    expect(followUpTickMinutes({ [FOLLOW_UP_TICK_ENV]: "7.5" })).toBe(7.5);
  });
});

describe("scheduleFollowUp", () => {
  it("writes nothing without a scheduler", async () => {
    const insertJob = vi.fn(async () => "inserted" as const);

    const result = await scheduleFollowUp(
      { userId: "user-1", phone: "+21628287799", target: { kind: "job", id: "abc123" } },
      { tickMinutes: null, insertJob },
    );

    expect(result).toEqual({ scheduled: false, reason: "no_scheduler" });
    expect(insertJob).not.toHaveBeenCalled();
  });

  it("writes nothing when the tick is too slow", async () => {
    const insertJob = vi.fn(async () => "inserted" as const);

    const result = await scheduleFollowUp(
      { userId: "user-1", phone: "+21628287799", target: { kind: "job", id: "abc123" } },
      { tickMinutes: FOLLOW_UP_MAX_TICK_MINUTES + 1, insertJob },
    );

    expect(result).toEqual({ scheduled: false, reason: "tick_too_slow" });
    expect(insertJob).not.toHaveBeenCalled();
  });

  it("accepts the boundary interval", async () => {
    const insertJob = vi.fn(async () => "inserted" as const);

    const result = await scheduleFollowUp(
      { userId: "user-1", phone: "+21628287799", target: { kind: "job", id: "abc123" } },
      { tickMinutes: FOLLOW_UP_MAX_TICK_MINUTES, insertJob },
    );

    expect(result.scheduled).toBe(true);
    expect(insertJob).toHaveBeenCalledTimes(1);
  });

  it("queues the first cycle five minutes out with its own idempotency key", async () => {
    const rows: FollowUpJobInsert[] = [];

    const result = await scheduleFollowUp(
      {
        userId: "user-1",
        phone: "+21628287799",
        target: { kind: "job", id: "abc123" },
        label: "بناء الصفحة",
      },
      {
        tickMinutes: 5,
        now: NOW,
        insertJob: async (row) => {
          rows.push(row);
          return "inserted";
        },
      },
    );

    expect(result).toEqual({
      scheduled: true,
      runAt: new Date(NOW.getTime() + FOLLOW_UP_FIRST_DELAY_MS).toISOString(),
      idempotencyKey: "followup:job:abc123:1",
    });
    expect(rows[0]).toMatchObject({
      user_id: "user-1",
      kind: "follow_up",
      status: "pending",
      idempotency_key: "followup:job:abc123:1",
      payload: {
        user_id: "user-1",
        phone: "+21628287799",
        target: { kind: "job", id: "abc123" },
        label: "بناء الصفحة",
        cycle: 1,
      },
    });
  });

  it("gives every cycle its own key", async () => {
    const keys: string[] = [];
    const deps = {
      tickMinutes: 5,
      now: NOW,
      insertJob: async (row: FollowUpJobInsert) => {
        keys.push(row.idempotency_key);
        return "inserted" as const;
      },
    };

    await scheduleFollowUp(
      { userId: "u", phone: "+2162", target: { kind: "commitment", id: "c-1" }, nextCycle: 2 },
      deps,
    );
    await scheduleFollowUp(
      { userId: "u", phone: "+2162", target: { kind: "commitment", id: "c-1" }, nextCycle: 3 },
      deps,
    );

    expect(keys).toEqual(["followup:commitment:c-1:2", "followup:commitment:c-1:3"]);
  });

  it("honours an explicit run time or delay", async () => {
    const rows: FollowUpJobInsert[] = [];
    const deps = {
      tickMinutes: 5,
      now: NOW,
      insertJob: async (row: FollowUpJobInsert) => {
        rows.push(row);
        return "inserted" as const;
      },
    };

    await scheduleFollowUp(
      {
        userId: "u",
        phone: "+2162",
        target: { kind: "job", id: "a" },
        delayMs: FOLLOW_UP_QUICK_DELAY_MS,
      },
      deps,
    );
    await scheduleFollowUp(
      {
        userId: "u",
        phone: "+2162",
        target: { kind: "job", id: "b" },
        runAt: "2026-12-15T11:30:00.000Z",
      },
      deps,
    );

    expect(rows[0]?.run_at).toBe(new Date(NOW.getTime() + FOLLOW_UP_QUICK_DELAY_MS).toISOString());
    expect(rows[1]?.run_at).toBe("2026-12-15T11:30:00.000Z");
  });

  it("treats an existing key as success (idempotent retry)", async () => {
    const result = await scheduleFollowUp(
      { userId: "u", phone: "+2162", target: { kind: "job", id: "abc" } },
      { tickMinutes: 5, insertJob: async () => "exists" },
    );

    expect(result.scheduled).toBe(true);
  });

  it("rejects an unusable target before any write", async () => {
    const insertJob = vi.fn(async () => "inserted" as const);

    await expect(
      scheduleFollowUp(
        { userId: "u", phone: "+2162", target: { kind: "job", id: "" } },
        { tickMinutes: 5, insertJob },
      ),
    ).rejects.toThrow("Invalid follow-up target");
    expect(insertJob).not.toHaveBeenCalled();
  });
});

describe("createFollowUpScheduleNext", () => {  it("maps the gate result to the executor contract", async () => {
    const unavailable = createFollowUpScheduleNext({ tickMinutes: null });
    await expect(
      unavailable({
        userId: "u",
        phone: "+2162",
        target: { kind: "job", id: "abc" },
        label: "المهمة",
        nextCycle: 2,
        runAt: NOW.toISOString(),
        progress: "none",
      }),
    ).resolves.toEqual({ scheduled: false, reason: "no_scheduler" });

    const rows: FollowUpJobInsert[] = [];
    const available = createFollowUpScheduleNext({
      tickMinutes: 5,
      insertJob: async (row) => {
        rows.push(row);
        return "inserted";
      },
    });
    await expect(
      available({
        userId: "u",
        phone: "+2162",
        target: { kind: "job", id: "abc" },
        label: "المهمة",
        nextCycle: 2,
        runAt: "2026-12-15T10:07:00.000Z",
        progress: "some",
      }),
    ).resolves.toEqual({ scheduled: true });
    expect(rows[0]?.payload.last_progress).toBe("some");
    expect(rows[0]?.run_at).toBe("2026-12-15T10:07:00.000Z");
  });
});

describe("cancelFollowUpJobs", () => {
  it("cancels the pending cycles of one target", async () => {
    const updateJobs = vi.fn(async () => 2);

    const cancelled = await cancelFollowUpJobs(
      { kind: "commitment", id: "c-1" },
      { updateJobs },
    );

    expect(cancelled).toBe(2);
    expect(updateJobs).toHaveBeenCalledWith(
      { kind: "commitment", id: "c-1" },
      expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
    );
  });

  it("does nothing for an unusable target", async () => {
    const updateJobs = vi.fn(async () => 0);

    await expect(cancelFollowUpJobs({ kind: "job", id: "" }, { updateJobs })).resolves.toBe(0);
    expect(updateJobs).not.toHaveBeenCalled();
  });
});
