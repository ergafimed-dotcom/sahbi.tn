import { describe, expect, it, vi } from "vitest";

import { createBackgroundExecutor, MESSAGES_RETENTION_LIMIT } from "@/jobs/background-executor";
import type { DueJob } from "@/jobs/runner";

function job(overrides: Partial<DueJob> = {}): DueJob {
  return { id: "j1", kind: "background_task", payload: {}, attempts: 0, ...overrides };
}

describe("createBackgroundExecutor", () => {
  it("runs the retention sweep with the 30-message window", async () => {
    const trimMessages = vi.fn(async () => 7);
    const executor = createBackgroundExecutor({
      send: vi.fn(async () => {}),
      trimMessages,
      getUserPhone: vi.fn(async () => null),
    });

    await executor.execute(job({ kind: "messages_retention" }));
    expect(trimMessages).toHaveBeenCalledWith(MESSAGES_RETENTION_LIMIT);
    expect(MESSAGES_RETENTION_LIMIT).toBe(30);
  });

  it("notifies the user when the queued task asks for it", async () => {
    const send = vi.fn(async () => {});
    const executor = createBackgroundExecutor({
      send,
      trimMessages: vi.fn(async () => 0),
      getUserPhone: vi.fn(async () => "+21620000000"),
    });

    await executor.execute(
      job({
        payload: {
          user_id: "u1",
          summary: "بحث خلفي",
          notify_text: "النتيجة واجدة",
        },
      }),
    );

    expect(send).toHaveBeenCalledWith({ to: "+21620000000", text: "النتيجة واجدة" });
  });

  it("fails loudly on an unknown job kind instead of silently succeeding", async () => {
    const executor = createBackgroundExecutor({
      send: vi.fn(async () => {}),
      trimMessages: vi.fn(async () => 0),
      getUserPhone: vi.fn(async () => null),
    });

    await expect(executor.execute(job({ kind: "mystery_job" }))).rejects.toThrow(
      "Unsupported background job kind",
    );
  });
});
