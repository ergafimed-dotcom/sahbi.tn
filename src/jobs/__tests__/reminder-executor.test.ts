import { describe, expect, it } from "vitest";

import {
  createReminderExecutor,
  type ReminderContext,
  type ReminderSentRecord,
} from "@/jobs/reminder-executor";
import type { DueJob } from "@/jobs/runner";

const job: DueJob = {
  id: "j1",
  kind: "commitment_reminder",
  payload: { commitment_id: "c1" },
  attempts: 0,
};

function createContext(overrides: Partial<ReminderContext> = {}) {
  const sent: Array<{ to: string; text: string }> = [];
  const context: ReminderContext = {
    async getCommitment() {
      return { id: "c1", user_id: "u1", title: "Call Sami", status: "open" };
    },
    async getUserPhone() {
      return "+21628287799";
    },
    async send(message) {
      sent.push(message);
    },
    ...overrides,
  };
  return { context, sent };
}

describe("reminder executor", () => {
  it("sends the reminder for an open commitment", async () => {
    const { context, sent } = createContext();
    await createReminderExecutor(context).execute(job);
    expect(sent).toEqual([
      {
        to: "+21628287799",
        text: "⏰ تذكير: Call Sami",
        userId: "u1",
        dedupeKey: "reminder:j1",
      },
    ]);
  });

  it("returns the Meta message id and records the sent reminder", async () => {
    const recorded: ReminderSentRecord[] = [];
    const { context } = createContext({
      async send() {
        return ["wamid.42"];
      },
      async recordSent(record) {
        recorded.push(record);
      },
    });
    const result = await createReminderExecutor(context).execute({
      ...job,
      payload: { commitment_id: "c1", trace_id: "trace-7" },
    });
    expect(result).toMatchObject({ traceId: "trace-7", waMessageId: "wamid.42" });
    expect(recorded).toEqual([
      {
        userId: "u1",
        commitmentId: "c1",
        phone: "+21628287799",
        text: "⏰ تذكير: Call Sami",
        waMessageIds: ["wamid.42"],
        traceId: "trace-7",
      },
    ]);
  });

  it("never fails the job when recording the sent reminder fails", async () => {
    const { context } = createContext({
      async send() {
        return ["wamid.42"];
      },
      async recordSent() {
        throw new Error("db down");
      },
    });
    await expect(createReminderExecutor(context).execute(job)).resolves.toMatchObject({
      waMessageId: "wamid.42",
    });
  });

  it("does nothing when the task is completed", async () => {
    const { context, sent } = createContext({
      getCommitment: async () => ({ id: "c1", user_id: "u1", title: "Call Sami", status: "completed" }),
    });
    await createReminderExecutor(context).execute(job);
    expect(sent).toHaveLength(0);
  });

  it("fails when the user has no WhatsApp number", async () => {
    const { context } = createContext({ getUserPhone: async () => null });
    await expect(createReminderExecutor(context).execute(job)).rejects.toThrow(/WhatsApp/);
  });

  it("fails on unknown job kinds or missing payload", async () => {
    const { context } = createContext();
    await expect(
      createReminderExecutor(context).execute({ ...job, kind: "other" }),
    ).rejects.toThrow(/Unsupported/);
    await expect(
      createReminderExecutor(context).execute({ ...job, payload: {} }),
    ).rejects.toThrow(/commitment_id/);
  });
});
