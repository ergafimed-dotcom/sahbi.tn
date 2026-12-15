import { beforeEach, describe, expect, it, vi } from "vitest";

import { activeCompass, resetCompassCache } from "@/lib/learning/compass-cache";
import type { CompassRecord } from "@/lib/learning/contracts";
import type { LearningStore } from "@/lib/learning/store";

const record: CompassRecord = {
  compass: "النبرة:\n- جاوب بجملة واحدة.",
  version: 3,
  lessonsUsed: 1,
  checksum: "abc",
  lastDailyRunAt: "2026-12-15T00:00:00.000Z",
  lastWeeklyRunAt: null,
};

function fakeStore(compass: CompassRecord | null = record) {
  const readCompass = vi.fn(async () => compass);
  const store: LearningStore = {
    async addSignal() {},
    async readSignals() {
      return [];
    },
    async markProcessed() {},
    async upsertLesson() {},
    async readLessons() {
      return [];
    },
    async retireLessons() {},
    readCompass,
    async writeCompass() {
      return 1;
    },
    async runsDue() {
      return { dailyDue: false, weeklyDue: false, lastDailyRunAt: null, lastWeeklyRunAt: null };
    },
  };
  return { store, readCompass };
}

beforeEach(() => resetCompassCache());

describe("activeCompass", () => {
  it("returns null immediately when learning is disabled", async () => {
    const { store, readCompass } = fakeStore();
    expect(await activeCompass({ store, enabled: false })).toBeNull();
    expect(readCompass).not.toHaveBeenCalled();
  });

  it("reads once and serves the cache inside the TTL", async () => {
    const { store, readCompass } = fakeStore();
    expect(await activeCompass({ store, enabled: true, now: 1_000 })).toContain("جاوب");
    expect(await activeCompass({ store, enabled: true, now: 1_000 + 299_000 })).toContain("جاوب");
    expect(readCompass).toHaveBeenCalledTimes(1);
  });

  it("re-reads after the TTL", async () => {
    const { store, readCompass } = fakeStore();
    await activeCompass({ store, enabled: true, now: 0 });
    await activeCompass({ store, enabled: true, now: 301_000 });
    expect(readCompass).toHaveBeenCalledTimes(2);
  });

  it("returns null for an empty compass", async () => {
    const { store } = fakeStore({ ...record, compass: "   " });
    expect(await activeCompass({ store, enabled: true, now: 0 })).toBeNull();
  });

  it("keeps the last known value when a refresh fails", async () => {
    const { store } = fakeStore();
    await activeCompass({ store, enabled: true, now: 0 });

    const failing: LearningStore = {
      ...store,
      async readCompass() {
        throw new Error("db down");
      },
    };
    expect(await activeCompass({ store: failing, enabled: true, now: 301_000 })).toContain("جاوب");
  });

  it("returns null (never throws) when the first read fails", async () => {
    const { store } = fakeStore();
    const failing: LearningStore = {
      ...store,
      async readCompass() {
        throw new Error("db down");
      },
    };
    expect(await activeCompass({ store: failing, enabled: true, now: 0 })).toBeNull();
  });
});
