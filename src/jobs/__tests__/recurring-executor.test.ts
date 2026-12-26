import { describe, expect, it } from "vitest";

import {
  createRecurringExecutor,
  recurrenceReminderText,
  type RecurringContext,
  type RecurringSentRecord,
  type RecurringTaskState,
} from "@/jobs/recurring-tasks";
import type { DueJob } from "@/jobs/runner";

const task: RecurringTaskState = {
  id: "r1",
  user_id: "u1",
  title: "قراءة كتاب",
  rule: { type: "daily", hour: 10, minute: 0, everyDays: 1 },
  timezone: "Africa/Tunis",
  status: "active",
};

const job: DueJob = {
  id: "j1",
  kind: "recurring_reminder",
  payload: { recurrence_id: "r1", phone: "+21628287799" },
  attempts: 0,
  // 10:00 in Tunisia (UTC+1) on 11 December 2026.
  runAt: "2026-12-11T09:00:00.000Z",
};

function createContext(overrides: Partial<RecurringContext> = {}) {
  const sent: Array<{
    to: string;
    text: string;
    title: string;
    userId: string;
    dedupeKey?: string;
  }> = [];
  const enqueued: Array<{ recurrenceId: string; runAt: string; label?: string }> = [];
  const updated: Array<{ id: string; nextRunAt: string }> = [];
  const context: RecurringContext = {
    async getTask() {
      return task;
    },
    async getUserPhone() {
      return "+21628287799";
    },
    async enqueueNext(input) {
      enqueued.push({
        recurrenceId: input.recurrenceId,
        runAt: input.runAt,
        ...(input.label ? { label: input.label } : {}),
      });
    },
    async updateAfterRun(id, patch) {
      updated.push({ id, nextRunAt: patch.nextRunAt });
    },
    async send(input) {
      sent.push(input);
    },
    now: () => new Date("2026-12-11T09:01:00.000Z"),
    ...overrides,
  };
  return { context, sent, enqueued, updated };
}

describe("recurring executor", () => {
  it("enqueues the next occurrence before sending and records the run", async () => {
    const { context, sent, enqueued, updated } = createContext();
    await createRecurringExecutor(context).execute(job);

    expect(enqueued).toEqual([
      { recurrenceId: "r1", runAt: "2026-12-12T09:00:00.000Z" },
    ]);
    expect(sent).toEqual([
      {
        to: "+21628287799",
        text: "⏰ تذكير: قراءة كتاب",
        title: "قراءة كتاب",
        userId: "u1",
        dedupeKey: "recurring:j1",
      },
    ]);
    expect(updated).toEqual([{ id: "r1", nextRunAt: "2026-12-12T09:00:00.000Z" }]);
  });

  it("returns the Meta message id and records the sent routine reminder", async () => {
    const recorded: RecurringSentRecord[] = [];
    const { context } = createContext({
      async send() {
        return ["wamid.routine"];
      },
      async recordSent(record) {
        recorded.push(record);
      },
    });
    const result = await createRecurringExecutor(context).execute({
      ...job,
      payload: { recurrence_id: "r1", phone: "+21628287799", trace_id: "trace-r" },
    });
    expect(result).toMatchObject({ traceId: "trace-r", waMessageId: "wamid.routine" });
    expect(recorded).toEqual([
      {
        userId: "u1",
        recurrenceId: "r1",
        title: "قراءة كتاب",
        phone: "+21628287799",
        text: "⏰ تذكير: قراءة كتاب",
        waMessageIds: ["wamid.routine"],
        traceId: "trace-r",
      },
    ]);
  });

  it("skips cancelled or paused routines without sending", async () => {
    const { context, sent, enqueued } = createContext({
      async getTask() {
        return { ...task, status: "cancelled" };
      },
    });
    await createRecurringExecutor(context).execute(job);
    expect(sent).toHaveLength(0);
    expect(enqueued).toHaveLength(0);
  });

  it("skips missed occurrences when the tick runs late", async () => {
    const { context, enqueued } = createContext({
      now: () => new Date("2026-12-14T12:00:00.000Z"),
    });
    await createRecurringExecutor(context).execute(job);
    expect(enqueued[0]?.runAt).toBe("2026-12-15T09:00:00.000Z");
  });

  it("keeps chaining intervals from their anchored occurrence", async () => {
    const intervalTask: RecurringTaskState = {
      ...task,
      rule: { type: "interval", minutes: 30, anchor: "2026-12-11T09:00:00.000Z" },
    };
    const { context, enqueued } = createContext({
      async getTask() {
        return intervalTask;
      },
      now: () => new Date("2026-12-11T09:02:00.000Z"),
    });
    await createRecurringExecutor(context).execute(job);
    expect(enqueued[0]?.runAt).toBe("2026-12-11T09:30:00.000Z");
  });

  it("sends prayer reminders with the prayer label", async () => {
    const prayerTask: RecurringTaskState = {
      ...task,
      title: "الصلاة",
      rule: { type: "prayer", city: "tunis" },
    };
    const { context, sent } = createContext({
      async getTask() {
        return prayerTask;
      },
    });
    await createRecurringExecutor(context).execute({
      ...job,
      payload: { recurrence_id: "r1", phone: "+21628287799", label: "الظهر (تونس)" },
    });
    expect(sent[0]?.text).toBe("🕌 حان وقت صلاة الظهر (تونس)");
  });

  it("rejects unknown kinds or missing recurrence ids", async () => {
    const { context } = createContext();
    const executor = createRecurringExecutor(context);
    await expect(executor.execute({ ...job, kind: "other" })).rejects.toThrow(/Unsupported/);
    await expect(executor.execute({ ...job, payload: {} })).rejects.toThrow(/recurrence_id/);
  });

  it("builds reminder text", () => {
    expect(recurrenceReminderText({ title: "موعد", rule: task.rule })).toBe("⏰ تذكير: موعد");
  });
});
