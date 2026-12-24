import { describe, expect, it } from "vitest";

import type {
  CompassRecord,
  ConversationTurn,
  DistilledLesson,
  LearningRunsDue,
  LearningSignalRow,
  LearningSignalType,
  StoredLesson,
} from "@/lib/learning/contracts";
import {
  runDailyPass,
  runLearningTick,
  runWeeklyPass,
  type LearningTickResult,
} from "@/lib/learning/pipeline";
import type { LearningStore, WriteCompassInput } from "@/lib/learning/store";

const now = new Date("2026-12-15T10:00:00.000Z");

function signal(
  id: string,
  type: LearningSignalType,
  lessonKey: string,
  repeat = 1,
  createdAt = new Date(now.getTime() - 60 * 60 * 1000).toISOString(),
): LearningSignalRow {
  return {
    id,
    userId: "user-1",
    type,
    payload: { lesson_key: lessonKey, repeat },
    createdAt,
    processedAt: null,
  };
}

function lesson(overrides: Partial<StoredLesson> & { id: string }): StoredLesson {
  return {
    id: overrides.id,
    category: overrides.category ?? "tone",
    lesson: overrides.lesson ?? `درس ${overrides.id}`,
    signature: overrides.signature ?? `sig-${overrides.id}`,
    confidence: overrides.confidence ?? 0.8,
    evidence: overrides.evidence ?? 3,
    status: overrides.status ?? "active",
    lastSeenAt: overrides.lastSeenAt ?? "2026-12-14T10:00:00.000Z",
  };
}

interface FakeState {
  signals: LearningSignalRow[];
  lessons: StoredLesson[];
  due: LearningRunsDue;
  processed: string[];
  upserts: DistilledLesson[];
  retired: string[];
  compassWrites: WriteCompassInput[];
  compass: CompassRecord | null;
  failWrite: boolean;
  /** When set, the fake store exposes readRecentMessages (enables critique). */
  messages?: ConversationTurn[];
}

function fakeStore(seed: Partial<FakeState> = {}): { store: LearningStore; state: FakeState } {
  const state: FakeState = {
    signals: [],
    lessons: [],
    due: {
      dailyDue: true,
      weeklyDue: false,
      lastDailyRunAt: null,
      lastWeeklyRunAt: null,
    },
    processed: [],
    upserts: [],
    retired: [],
    compassWrites: [],
    compass: null,
    failWrite: false,
    ...seed,
  };

  const store: LearningStore = {
    async addSignal() {},
    async readSignals(sinceIso, limit) {
      return state.signals.filter((row) => row.createdAt >= sinceIso).slice(0, limit);
    },
    async markProcessed(ids) {
      state.processed.push(...ids);
    },
    async upsertLesson(item) {
      state.upserts.push(item);
      const existing = state.lessons.find((row) => row.signature === item.signature);
      if (existing) {
        existing.evidence += item.evidence;
        existing.confidence = Math.max(existing.confidence, item.confidence);
      } else {
        state.lessons.push({
          ...item,
          id: `lesson-${item.signature}`,
          status: "active",
          lastSeenAt: now.toISOString(),
        });
      }
    },
    async readLessons() {
      return state.lessons;
    },
    async retireLessons(ids) {
      state.retired.push(...ids);
    },
    async readCompass() {
      return state.compass;
    },
    async writeCompass(input) {
      if (state.failWrite) throw new Error("write failed");
      state.compassWrites.push(input);
      return 1;
    },
    async runsDue() {
      return state.due;
    },
    ...(state.messages
      ? {
          async readRecentMessages(sinceIso: string, limit: number) {
            return state.messages!
              .filter((turn) => turn.createdAt >= sinceIso)
              .slice(-limit);
          },
        }
      : {}),
  };

  return { store, state };
}

describe("runLearningTick", () => {
  it("does nothing when learning is disabled", async () => {
    const { store, state } = fakeStore();
    const result = await runLearningTick({ store, enabled: false });
    expect(result).toEqual({ skipped: "disabled" });
    expect(state.processed).toEqual([]);
  });

  it("does nothing when neither cycle is due", async () => {
    const { store } = fakeStore({
      due: { dailyDue: false, weeklyDue: false, lastDailyRunAt: null, lastWeeklyRunAt: null },
    });
    expect(await runLearningTick({ store, enabled: true, now })).toEqual({ skipped: "not_due" });
  });

  it("runs the daily pass: distils, upserts, writes the compass, marks signals", async () => {
    const { store, state } = fakeStore({
      signals: [
        signal("s1", "correction", "correction"),
        signal("s2", "correction", "correction"),
        signal("s3", "correction", "correction"),
        signal("s4", "positive", "positive"),
      ],
    });
    const result = await runLearningTick({ store, enabled: true, now });

    expect(result.daily).toMatchObject({ signals: 4, lessons: 1 });
    expect(state.upserts.map((item) => item.signature)).toEqual(["review-before-send"]);
    expect(state.compassWrites).toHaveLength(1);
    expect(state.compassWrites[0]).toMatchObject({ kind: "daily", lessonsUsed: 1 });
    expect(state.compassWrites[0]?.compass).toContain("راجع الجواب");
    expect(state.processed.sort()).toEqual(["s1", "s2", "s3", "s4"]);
    expect(result.weekly).toBeUndefined();
  });

  it("does not mark signals processed when the compass write fails", async () => {
    const { store, state } = fakeStore({
      signals: [
        signal("s1", "correction", "correction"),
        signal("s2", "correction", "correction"),
        signal("s3", "correction", "correction"),
      ],
      failWrite: true,
    });
    await expect(runLearningTick({ store, enabled: true, now })).rejects.toThrow("write failed");
    expect(state.processed).toEqual([]);
  });

  it("runs both cycles in order when both are due", async () => {
    const { store, state } = fakeStore({
      due: { dailyDue: true, weeklyDue: true, lastDailyRunAt: null, lastWeeklyRunAt: null },
      signals: [
        signal("s1", "style_preference", "style:arabic"),
        signal("s2", "style_preference", "style:arabic"),
        signal("s3", "style_preference", "style:arabic"),
      ],
    });
    await runLearningTick({ store, enabled: true, now });
    expect(state.compassWrites.map((write) => write.kind)).toEqual(["daily", "weekly"]);
  });

  it("runs the daily self-critique and injects its lessons into the compass", async () => {
    const { store, state } = fakeStore({
      messages: [
        { role: "user", text: "علاش الماء يغلي؟", createdAt: "2026-12-15T08:30:00.000Z" },
        { role: "assistant", text: "سوف نجيبك على هذا السؤال.", createdAt: "2026-12-15T08:30:04.000Z" },
      ],
    });
    const critic = async () => [
      {
        category: "dialect" as const,
        lesson: "جاوب بالدارجة التونسية بلا فصحى.",
        signature: "critique-darja-only",
        confidence: 0.8,
        evidence: 1,
      },
    ];

    const result = await runLearningTick({ store, enabled: true, now, critic });

    expect(result.daily).toMatchObject({ critiqueTurns: 2, critiqueLessons: 1 });
    expect(state.upserts.map((item) => item.signature)).toEqual(["critique-darja-only"]);
    expect(state.compassWrites[0]?.compass).toContain("جاوب بالدارجة التونسية");
    expect(state.compassWrites[0]).toMatchObject({ kind: "daily", lessonsUsed: 1 });
  });

  it("keeps the deterministic pass working when the critique fails", async () => {
    const { store, state } = fakeStore({
      messages: [
        { role: "user", text: "سؤال", createdAt: "2026-12-15T08:30:00.000Z" },
        { role: "assistant", text: "جواب", createdAt: "2026-12-15T08:30:04.000Z" },
      ],
      signals: [
        signal("s1", "correction", "correction"),
        signal("s2", "correction", "correction"),
        signal("s3", "correction", "correction"),
      ],
    });
    const critic = async () => {
      throw new Error("model unavailable");
    };

    const result = await runLearningTick({ store, enabled: true, now, critic });

    expect(result.daily).toMatchObject({
      signals: 3,
      lessons: 1,
      critiqueTurns: 2,
      critiqueLessons: 0,
      critiqueError: "model unavailable",
    });
    expect(state.processed.sort()).toEqual(["s1", "s2", "s3"]);
    expect(state.compassWrites[0]?.compass).toContain("راجع الجواب");
  });

  it("forces the daily pass even when the cycle is not due", async () => {
    const { store, state } = fakeStore({
      due: { dailyDue: false, weeklyDue: false, lastDailyRunAt: null, lastWeeklyRunAt: null },
    });

    const result = await runLearningTick({ store, enabled: true, now, force: true, critic: null });

    expect(result.skipped).toBeUndefined();
    expect(result.daily).toMatchObject({ signals: 0, lessons: 0 });
    expect(state.compassWrites).toHaveLength(1);
  });
});

describe("runWeeklyPass", () => {
  it("retires weak stale lessons and rewrites the compass", async () => {
    const weak = lesson({
      id: "weak",
      confidence: 0.2,
      lastSeenAt: "2026-10-01T00:00:00.000Z",
    });
    const strong = lesson({ id: "strong", confidence: 0.9, lesson: "قاعدة قوية" });
    const { store, state } = fakeStore({ lessons: [weak, strong] });

    const summary = await runWeeklyPass(store, now);

    expect(state.retired).toEqual(["weak"]);
    expect(summary).toMatchObject({ activeLessons: 1, retired: 1 });
    expect(state.compassWrites[0]?.kind).toBe("weekly");
    expect(state.compassWrites[0]?.compass).toContain("قاعدة قوية");
  });
});

describe("runDailyPass", () => {
  it("only reads signals inside the window", async () => {
    const old = signal(
      "old",
      "correction",
      "correction",
      1,
      new Date(now.getTime() - 48 * 60 * 60 * 1000).toISOString(),
    );
    const fresh = signal("fresh", "correction", "correction");
    const { store, state } = fakeStore({ signals: [old, fresh] });

    const summary = await runDailyPass(store, now, 500, 24);

    expect(summary.signals).toBe(1);
    expect(state.processed).toEqual(["fresh"]);
  });
});

/** Keep the result type used by the route compile-checked. */
const _result: LearningTickResult | null = null;
void _result;
