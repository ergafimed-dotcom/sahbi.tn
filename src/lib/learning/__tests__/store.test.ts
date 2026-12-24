import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import { createSupabaseLearningStore } from "@/lib/learning/store";

interface QueryResult {
  data: unknown;
  error: { message: string } | null;
}

interface RecordedCall {
  table: string;
  method: string;
  args: unknown[];
}

interface Builder {
  select(...args: unknown[]): Builder;
  gte(...args: unknown[]): Builder;
  is(...args: unknown[]): Builder;
  order(...args: unknown[]): Builder;
  update(...args: unknown[]): Builder;
  limit(...args: unknown[]): Promise<QueryResult>;
  in(...args: unknown[]): Promise<QueryResult>;
}

function fakeClient(options: {
  result?: QueryResult;
  rpc?: (name: string, params?: Record<string, unknown>) => Promise<QueryResult>;
} = {}): { client: SupabaseClient; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const result = options.result ?? { data: null, error: null };

  const table = (name: string): Builder => {
    const builder: Builder = {
      select: (...args) => {
        calls.push({ table: name, method: "select", args });
        return builder;
      },
      gte: (...args) => {
        calls.push({ table: name, method: "gte", args });
        return builder;
      },
      is: (...args) => {
        calls.push({ table: name, method: "is", args });
        return builder;
      },
      order: (...args) => {
        calls.push({ table: name, method: "order", args });
        return builder;
      },
      update: (...args) => {
        calls.push({ table: name, method: "update", args });
        return builder;
      },
      limit: async (...args) => {
        calls.push({ table: name, method: "limit", args });
        return result;
      },
      in: async (...args) => {
        calls.push({ table: name, method: "in", args });
        return result;
      },
    };
    return builder;
  };

  const client = {
    from: (name: string) => table(name),
    rpc: async (name: string, params?: Record<string, unknown>) => {
      calls.push({ table: "rpc", method: name, args: [params] });
      return options.rpc ? options.rpc(name, params) : { data: null, error: null };
    },
  } as unknown as SupabaseClient;

  return { client, calls };
}

const signalRow = {
  id: "signal-1",
  user_id: "user-1",
  signal_type: "correction",
  payload: { lesson_key: "correction", repeat: 2 },
  created_at: "2026-12-15T08:00:00.000Z",
  processed_at: null,
};

const lessonRow = {
  id: "lesson-1",
  category: "tone",
  lesson: "خلّي الردود قصيرة.",
  signature: "short-by-default",
  evidence_count: "4",
  confidence_score: "0.85",
  status: "active",
  last_seen_at: "2026-12-15T09:00:00.000Z",
};

describe("createSupabaseLearningStore", () => {
  it("writes a signal through the RPC with the scrubbed draft and a real uuid", async () => {
    const { client, calls } = fakeClient({
      rpc: async () => ({ data: "signal-1", error: null }),
    });
    const store = createSupabaseLearningStore(client);
    const messageUuid = "11111111-1111-4111-8111-111111111111";

    await store.addSignal(
      "user-1",
      {
        type: "correction",
        key: "correction",
        fingerprint: "fp",
        excerpt: "موش هكا",
        payload: { lesson_key: "correction" },
      },
      { messageId: messageUuid },
    );

    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ table: "rpc", method: "learning_signal_add" });
    expect(calls[0]?.args[0]).toMatchObject({
      p_user_id: "user-1",
      p_signal_type: "correction",
      p_fingerprint: "fp",
      p_excerpt: "موش هكا",
      p_message_id: messageUuid,
    });
  });

  it("drops a WhatsApp wamid instead of sending a non-uuid to the RPC", async () => {
    const { client, calls } = fakeClient({
      rpc: async () => ({ data: "signal-1", error: null }),
    });
    const store = createSupabaseLearningStore(client);

    await store.addSignal(
      "user-1",
      { type: "correction", key: "correction", fingerprint: "fp", payload: {} },
      { messageId: "wamid.HBgMNTQ5NgIBAhI" },
    );

    expect(calls[0]?.args[0]).toMatchObject({ p_message_id: null });
  });

  it("reads recent messages oldest first for the daily self-critique", async () => {
    const { client, calls } = fakeClient({
      result: {
        data: [
          { role: "assistant", content: "جواب جديد", created_at: "2026-12-24T10:00:05.000Z" },
          { role: "user", content: "سؤال", created_at: "2026-12-24T10:00:00.000Z" },
          { role: "system", content: "ignored", created_at: "2026-12-24T09:59:59.000Z" },
        ],
        error: null,
      },
    });
    const store = createSupabaseLearningStore(client);

    const turns = await store.readRecentMessages?.("2026-12-23T10:00:00.000Z", 120);

    expect(turns).toEqual([
      { role: "user", text: "سؤال", createdAt: "2026-12-24T10:00:00.000Z" },
      { role: "assistant", text: "جواب جديد", createdAt: "2026-12-24T10:00:05.000Z" },
    ]);
    expect(calls.map((call) => call.method)).toEqual(["select", "gte", "order", "limit"]);
    expect(calls[1]?.args).toEqual(["created_at", "2026-12-23T10:00:00.000Z"]);
    expect(calls[2]?.args).toEqual(["created_at", { ascending: false }]);
    expect(calls[3]?.args).toEqual([120]);
  });

  it("reads only unprocessed signals inside the window, oldest first", async () => {
    const { client, calls } = fakeClient({ result: { data: [signalRow], error: null } });
    const store = createSupabaseLearningStore(client);

    const rows = await store.readSignals("2026-12-15T00:00:00.000Z", 50);

    expect(rows).toEqual([
      {
        id: "signal-1",
        userId: "user-1",
        type: "correction",
        payload: { lesson_key: "correction", repeat: 2 },
        createdAt: "2026-12-15T08:00:00.000Z",
        processedAt: null,
      },
    ]);
    expect(calls.map((call) => call.method)).toEqual([
      "select",
      "gte",
      "is",
      "order",
      "limit",
    ]);
    expect(calls[2]?.args).toEqual(["processed_at", null]);
    expect(calls[3]?.args).toEqual(["created_at", { ascending: true }]);
  });

  it("maps stored lessons, including numeric strings from PostgREST", async () => {
    const { client } = fakeClient({ result: { data: [lessonRow], error: null } });
    const store = createSupabaseLearningStore(client);

    const lessons = await store.readLessons();

    expect(lessons[0]).toMatchObject({
      id: "lesson-1",
      category: "tone",
      evidence: 4,
      confidence: 0.85,
      status: "active",
    });
  });

  it("upserts a lesson through the RPC", async () => {
    const { client, calls } = fakeClient({
      rpc: async () => ({ data: "lesson-1", error: null }),
    });
    const store = createSupabaseLearningStore(client);

    await store.upsertLesson({
      category: "reasoning",
      lesson: "راجع الجواب.",
      signature: "review-before-send",
      confidence: 0.75,
      evidence: 3,
    });

    expect(calls[0]?.args[0]).toMatchObject({
      p_category: "reasoning",
      p_signature: "review-before-send",
      p_confidence: 0.75,
      p_evidence: 3,
    });
  });

  it("reads and writes the compass through the RPCs", async () => {
    const { client, calls } = fakeClient({
      rpc: async (name) => {
        if (name === "learning_compass_get") {
          return {
            data: {
              compass: "النبرة:\n- قصير.",
              version: 2,
              lessons_used: 1,
              checksum: "abc",
              last_daily_run_at: "2026-12-15T00:00:00.000Z",
              last_weekly_run_at: null,
            },
            error: null,
          };
        }
        if (name === "learning_compass_set") return { data: 3, error: null };
        return { data: null, error: null };
      },
    });
    const store = createSupabaseLearningStore(client);

    expect(await store.readCompass()).toMatchObject({ version: 2, lessonsUsed: 1, checksum: "abc" });
    expect(
      await store.writeCompass({
        compass: "النبرة:\n- قصير.",
        lessonsUsed: 1,
        checksum: "abc",
        kind: "daily",
      }),
    ).toBe(3);

    expect(calls.map((call) => call.method)).toEqual([
      "learning_compass_get",
      "learning_compass_set",
    ]);
    expect(calls[1]?.args[0]).toMatchObject({ p_kind: "daily", p_lessons_used: 1 });
  });

  it("maps the due flags", async () => {
    const { client } = fakeClient({
      rpc: async () => ({
        data: {
          daily_due: true,
          weekly_due: false,
          last_daily_run_at: null,
          last_weekly_run_at: "2026-12-10T00:00:00.000Z",
        },
        error: null,
      }),
    });
    const store = createSupabaseLearningStore(client);
    expect(await store.runsDue()).toEqual({
      dailyDue: true,
      weeklyDue: false,
      lastDailyRunAt: null,
      lastWeeklyRunAt: "2026-12-10T00:00:00.000Z",
    });
  });

  it("surfaces a Supabase error instead of silently succeeding", async () => {
    const { client } = fakeClient({
      rpc: async () => ({ data: null, error: { message: "permission denied" } }),
    });
    const store = createSupabaseLearningStore(client);
    await expect(
      store.addSignal("user-1", {
        type: "correction",
        key: "correction",
        fingerprint: "fp",
        payload: {},
      }),
    ).rejects.toThrow("permission denied");
  });
});
