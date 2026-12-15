import { describe, expect, it, vi } from "vitest";

import type { LearningSignalDraft } from "@/lib/learning/contracts";
import { captureTurnSignals } from "@/lib/learning/capture";
import type { LearningStore } from "@/lib/learning/store";

function fakeStore(overrides: Partial<LearningStore> = {}) {
  const addSignal = vi.fn<LearningStore["addSignal"]>(async () => {});
  const store: LearningStore = {
    addSignal,
    async readSignals() {
      return [];
    },
    async markProcessed() {},
    async upsertLesson() {},
    async readLessons() {
      return [];
    },
    async retireLessons() {},
    async readCompass() {
      return null;
    },
    async writeCompass() {
      return 0;
    },
    async runsDue() {
      return {
        dailyDue: false,
        weeklyDue: false,
        lastDailyRunAt: null,
        lastWeeklyRunAt: null,
      };
    },
    ...overrides,
  };
  return { store, addSignal };
}

describe("captureTurnSignals", () => {
  it("does nothing when learning is disabled", async () => {
    const { store, addSignal } = fakeStore();
    expect(await captureTurnSignals({ userId: "u", text: "موش هكا", history: [] }, { store, enabled: false }))
      .toBe(0);
    expect(addSignal).not.toHaveBeenCalled();
  });

  it("stores every detected signal with the message id", async () => {
    const { store, addSignal } = fakeStore();
    const stored = await captureTurnSignals(
      {
        userId: "user-1",
        messageId: "msg-1",
        text: "موش هكا، قصّر وبلا إيموجي",
        history: [{ role: "model", text: "جواب" }],
      },
      { store, enabled: true },
    );
    expect(stored).toBe(3);
    expect(addSignal).toHaveBeenCalledTimes(3);
    expect(addSignal).toHaveBeenLastCalledWith(
      "user-1",
      expect.objectContaining({ type: "style_preference" }),
      { messageId: "msg-1" },
    );
  });

  it("uses the previous user turn to detect a repeated question", async () => {
    const { store, addSignal } = fakeStore();
    await captureTurnSignals(
      {
        userId: "user-1",
        text: "علاش الماء يغلي على 100 درجة؟",
        history: [
          { role: "user", text: "علاش الماء يغلي على 100 درجة" },
          { role: "model", text: "جواب" },
        ],
      },
      { store, enabled: true },
    );
    expect(addSignal.mock.calls.some(([, draft]) => draft.type === "repeat_question")).toBe(true);
  });

  it("keeps going when one signal is rejected", async () => {
    const addSignal = vi.fn(async (_userId: string, draft: LearningSignalDraft) => {
      if (draft.type === "correction") throw new Error("db down");
    });
    const store: LearningStore = {
      addSignal,
      async readSignals() {
        return [];
      },
      async markProcessed() {},
      async upsertLesson() {},
      async readLessons() {
        return [];
      },
      async retireLessons() {},
      async readCompass() {
        return null;
      },
      async writeCompass() {
        return 0;
      },
      async runsDue() {
        return {
          dailyDue: false,
          weeklyDue: false,
          lastDailyRunAt: null,
          lastWeeklyRunAt: null,
        };
      },
    };

    const stored = await captureTurnSignals(
      { userId: "u", text: "موش هكا، قصّر", history: [] },
      { store, enabled: true },
    );
    expect(stored).toBe(1);
    expect(addSignal).toHaveBeenCalledTimes(2);
  });

  it("stores nothing for an empty message", async () => {
    const { store, addSignal } = fakeStore();
    expect(await captureTurnSignals({ userId: "u", text: "  ", history: [] }, { store, enabled: true }))
      .toBe(0);
    expect(addSignal).not.toHaveBeenCalled();
  });
});
