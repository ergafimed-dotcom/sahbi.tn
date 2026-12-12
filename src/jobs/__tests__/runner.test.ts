import { describe, expect, it } from "vitest";

import { runDueJobs, type DueJob, type JobStore } from "@/jobs/runner";

function createStore(jobs: DueJob[]) {
  const done: string[] = [];
  const failed: Array<{ id: string; error: string }> = [];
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
  };
  return { store, done, failed, calls };
}

const job = (id: string): DueJob => ({ id, kind: "commitment_reminder", payload: {}, attempts: 0 });

describe("runDueJobs", () => {
  it("executes claimed jobs and records successes and failures", async () => {
    const { store, done, failed } = createStore([job("a"), job("b")]);
    const summary = await runDueJobs({
      store,
      now: new Date("2026-12-09T10:00:00Z"),
      executor: {
        async execute(current) {
          if (current.id === "b") throw new Error("send failed");
        },
      },
    });

    expect(summary).toEqual({ claimed: 2, done: 1, failed: 1 });
    expect(done).toEqual(["a"]);
    expect(failed).toEqual([{ id: "b", error: "send failed" }]);
  });

  it("returns an empty summary when nothing is due", async () => {
    const { store, calls } = createStore([]);
    const summary = await runDueJobs({ store, executor: { execute: async () => {} }, limit: 5 });
    expect(summary).toEqual({ claimed: 0, done: 0, failed: 0 });
    expect(calls[0]?.limit).toBe(5);
  });
});
