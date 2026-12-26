import { describe, expect, it } from "vitest";

import { jobRetryDelayMs, runDueJobs, type DueJob, type JobStore } from "@/jobs/runner";

function createStore(jobs: DueJob[]) {
  const done: string[] = [];
  const failed: Array<{ id: string; error: string }> = [];
  const retried: Array<{ id: string; error: string; runAt: string }> = [];
  const calls: Array<{ now: string; limit: number }> = [];
  const store: JobStore = {
    async claimDue(now, limit) {
      calls.push({ now, limit });
      return jobs;
    },
    async markDone(id) {
      done.push(id);
    },
    async markFailed(id, error) {
      failed.push({ id, error });
    },
    async reschedule(id, error, runAt) {
      retried.push({ id, error, runAt });
    },
  };
  return { store, done, failed, retried, calls };
}

const job = (id: string, attempts = 0): DueJob => ({
  id,
  kind: "commitment_reminder",
  payload: {},
  attempts,
});

describe("runDueJobs", () => {
  it("executes claimed jobs and records successes and terminal failures", async () => {
    const { store, done, failed, retried } = createStore([job("a"), job("b", 3)]);
    const summary = await runDueJobs({
      store,
      now: new Date("2026-12-09T10:00:00Z"),
      executor: {
        async execute(current) {
          if (current.id === "b") throw new Error("send failed");
        },
      },
    });

    expect(summary).toEqual({ claimed: 2, done: 1, failed: 1, retried: 0 });
    expect(done).toEqual(["a"]);
    expect(failed).toEqual([{ id: "b", error: "send failed" }]);
    expect(retried).toEqual([]);
  });

  it("passes the executor result (trace id, Meta message id) to markDone", async () => {
    const results: unknown[] = [];
    const store: JobStore = {
      async claimDue() {
        return [job("a")];
      },
      async markDone(_id, result) {
        results.push(result);
      },
      async markFailed() {},
    };

    await runDueJobs({
      store,
      now: new Date("2026-12-09T10:00:00Z"),
      executor: {
        async execute() {
          return { traceId: "trace-1", waMessageId: "wamid.9" };
        },
      },
    });

    expect(results).toEqual([{ traceId: "trace-1", waMessageId: "wamid.9" }]);
  });

  it("reschedules a transient failure instead of dropping the reminder", async () => {
    const { store, failed, retried } = createStore([job("r", 1)]);
    const summary = await runDueJobs({
      store,
      now: new Date("2026-12-09T10:00:00Z"),
      executor: {
        async execute() {
          throw new Error("network");
        },
      },
    });

    expect(summary).toEqual({ claimed: 1, done: 0, failed: 0, retried: 1 });
    expect(failed).toEqual([]);
    expect(retried[0]?.id).toBe("r");
    expect(retried[0]?.runAt).toBe("2026-12-09T10:01:00.000Z");
  });

  it("returns an empty summary when nothing is due", async () => {
    const { store, calls } = createStore([]);
    const summary = await runDueJobs({ store, executor: { execute: async () => {} }, limit: 5 });
    expect(summary).toEqual({ claimed: 0, done: 0, failed: 0, retried: 0 });
    expect(calls[0]?.limit).toBe(5);
  });

  it("caps the retry backoff at 30 minutes", () => {
    expect(jobRetryDelayMs(0)).toBe(30_000);
    expect(jobRetryDelayMs(20)).toBe(30 * 60_000);
  });
});
