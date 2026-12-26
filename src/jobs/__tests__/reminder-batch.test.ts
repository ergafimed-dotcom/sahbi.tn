import { describe, expect, it } from "vitest";

import {
  combineReminderTexts,
  createReminderBatchExecutor,
  type ReminderBatchContext,
} from "@/jobs/reminder-batch";
import type { DueJob } from "@/jobs/runner";

const commitmentJob = (id: string, commitmentId: string): DueJob => ({
  id,
  kind: "commitment_reminder",
  payload: { commitment_id: commitmentId, phone: "+21628287799", trace_id: `trace-${id}` },
  attempts: 0,
  groupKey: "reminder:+21628287799",
});

const recurringJob = (id: string, recurrenceId: string): DueJob => ({
  id,
  kind: "recurring_reminder",
  payload: { recurrence_id: recurrenceId, phone: "+21628287799", trace_id: `trace-${id}` },
  attempts: 0,
  groupKey: "reminder:+21628287799",
  runAt: "2026-12-11T09:00:00.000Z",
});

describe("combineReminderTexts", () => {
  it("keeps a single reminder unchanged", () => {
    expect(combineReminderTexts(["⏰ تذكير: Call Sami"])).toBe("⏰ تذكير: Call Sami");
  });

  it("joins several reminders into one bulleted message", () => {
    expect(
      combineReminderTexts(["⏰ تذكير: Call Sami", "⏰ تذكير: قراءة كتاب", "🕌 حان وقت صلاة العصر"]),
    ).toBe("⏰ تذكيراتك:\n• Call Sami\n• قراءة كتاب\n• حان وقت صلاة العصر");
  });
});

describe("reminder batch executor", () => {
  function setup() {
    const sent: Array<{ to: string; text: string; userId: string; dedupeKey?: string }> = [];
    const enqueued: Array<{ recurrenceId: string; runAt: string }> = [];
    const recordedCommitments: Array<{ commitmentId: string; text: string }> = [];
    const recordedRecurring: Array<{ recurrenceId: string; text: string }> = [];
    const context: ReminderBatchContext = {
      async getCommitment(id) {
        if (id === "done") {
          return { id, user_id: "u1", title: "Done", status: "completed" };
        }
        return {
          id,
          user_id: "u1",
          title: id === "c1" ? "Call Sami" : "Send report",
          status: "open",
        };
      },
      async getRecurringTask(id) {
        return {
          id,
          user_id: "u1",
          title: "قراءة كتاب",
          rule: { type: "daily", hour: 10, minute: 0, everyDays: 1 },
          timezone: "Africa/Tunis",
          status: "active",
        };
      },
      async getUserPhone() {
        return "+21628287799";
      },
      async enqueueNext(input) {
        enqueued.push({ recurrenceId: input.recurrenceId, runAt: input.runAt });
      },
      async updateRecurringAfterRun() {},
      async send(input) {
        sent.push(input);
        return ["wamid.combined"];
      },
      async recordCommitmentSent(input) {
        recordedCommitments.push({ commitmentId: input.commitmentId, text: input.text });
      },
      async recordRecurringSent(input) {
        recordedRecurring.push({ recurrenceId: input.recurrenceId, text: input.text });
      },
      now: () => new Date("2026-12-11T09:01:00.000Z"),
    };
    return { executor: createReminderBatchExecutor(context), sent, enqueued, recordedCommitments, recordedRecurring };
  }

  it("sends simultaneous reminders as ONE message and keeps every job result", async () => {
    const { executor, sent, recordedCommitments } = setup();

    const results = await executor.executeBatch!([
      commitmentJob("j1", "c1"),
      commitmentJob("j2", "c2"),
    ]);

    expect(sent).toEqual([
      {
        to: "+21628287799",
        text: "⏰ تذكيراتك:\n• Call Sami\n• Send report",
        userId: "u1",
        dedupeKey: "reminder-batch:j1",
      },
    ]);
    expect(results).toEqual({
      j1: { traceId: "trace-j1", waMessageId: "wamid.combined" },
      j2: { traceId: "trace-j2", waMessageId: "wamid.combined" },
    });
    expect(recordedCommitments).toEqual([
      { commitmentId: "c1", text: "⏰ تذكيراتك:\n• Call Sami\n• Send report" },
      { commitmentId: "c2", text: "⏰ تذكيراتك:\n• Call Sami\n• Send report" },
    ]);
  });

  it("mixes commitment and recurring reminders, chains the next occurrence", async () => {
    const { executor, sent, enqueued, recordedRecurring } = setup();

    const results = await executor.executeBatch!([
      commitmentJob("j1", "c1"),
      recurringJob("j2", "r1"),
    ]);

    expect(sent).toHaveLength(1);
    expect(sent[0]?.text).toBe("⏰ تذكيراتك:\n• Call Sami\n• قراءة كتاب");
    expect(enqueued).toEqual([{ recurrenceId: "r1", runAt: "2026-12-12T09:00:00.000Z" }]);
    expect(recordedRecurring[0]?.recurrenceId).toBe("r1");
    expect(results).toMatchObject({
      j1: { traceId: "trace-j1", waMessageId: "wamid.combined" },
      j2: { traceId: "trace-j2", waMessageId: "wamid.combined" },
    });
  });

  it("skips completed commitments without sending anything", async () => {
    const { executor, sent } = setup();
    const results = await executor.executeBatch!([commitmentJob("j1", "done")]);
    expect(sent).toHaveLength(0);
    expect(results).toEqual({ j1: { traceId: "trace-j1" } });
  });
});
