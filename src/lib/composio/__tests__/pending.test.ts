import { beforeEach, describe, expect, it, vi } from "vitest";

const { store } = vi.hoisted(() => ({
  store: new Map<string, Map<string, string>>(),
}));

vi.mock("@/memory", () => ({
  createSupabaseMemoryService: () => ({
    accounts: {
      getOrCreateByPhone: async (phone: string) => ({
        id: phone,
        phone,
        plan: "pro",
        createdAt: new Date().toISOString(),
      }),
    },
    preferences: {
      get: async (userId: string, key: string) => {
        const value = store.get(userId)?.get(key);
        return value === undefined
          ? null
          : { user_id: userId, key, value, updated_at: new Date().toISOString() };
      },
      set: async (userId: string, key: string, value: string) => {
        const bucket = store.get(userId) ?? new Map<string, string>();
        bucket.set(key, value);
        store.set(userId, bucket);
        return { user_id: userId, key, value, updated_at: new Date().toISOString() };
      },
      remove: async (userId: string, key: string) => store.get(userId)?.delete(key) ?? false,
    },
  }),
}));

import {
  clearPendingIntegration,
  loadPendingIntegration,
  PENDING_TTL_MS,
  savePendingIntegration,
} from "../pending";

beforeEach(() => {
  store.clear();
});

describe("pending integration marker (Supabase preferences)", () => {
  it("remembers the provider sent to one phone and clears it", async () => {
    await savePendingIntegration("+21620000000", "canva");
    const loaded = await loadPendingIntegration("+21620000000");
    expect(loaded?.provider).toBe("canva");
    await clearPendingIntegration("+21620000000");
    expect(await loadPendingIntegration("+21620000000")).toBeNull();
  });

  it("isolates phones from each other", async () => {
    await savePendingIntegration("+21620000001", "gmail");
    expect(await loadPendingIntegration("+21620000002")).toBeNull();
    expect((await loadPendingIntegration("+21620000001"))?.provider).toBe("gmail");
  });

  it("treats an old marker as stale", async () => {
    await savePendingIntegration("+21620000003", "github");
    const later = Date.now() + PENDING_TTL_MS + 1_000;
    expect(await loadPendingIntegration("+21620000003", later)).toBeNull();
  });
});
