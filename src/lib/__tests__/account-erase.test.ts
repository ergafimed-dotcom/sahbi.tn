import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  rpc: vi.fn(),
  deletePublishedPages: vi.fn(),
  deleteUserConnectedAccounts: vi.fn(),
}));

vi.mock("@/lib/supabase/client", () => ({
  getSupabaseAdmin: () => ({ from: mocks.from, rpc: mocks.rpc }),
}));

vi.mock("@/lib/pages/publisher", () => ({
  deletePublishedPages: mocks.deletePublishedPages,
  myPagesBaseUrl: () => "https://my.sahbi.tn/cloud",
  publicPagesBaseUrl: () => "https://agent.sahbi.tn/cloud",
}));

vi.mock("@/lib/composio/sessions", () => ({
  deleteUserConnectedAccounts: mocks.deleteUserConnectedAccounts,
}));

import { eraseAccount, eraseCategory, type AccountScope } from "@/lib/account/erase";

const scope: AccountScope = {
  accountId: "acc-1",
  phones: ["+21620000001"],
  userIds: ["user-1", "user-2"],
};

type Call = [string, ...unknown[]];

/** Chainable Supabase query stand-in that records every call it receives. */
function query(result: unknown, calls: Call[]) {
  const builder: Record<string, unknown> = {};
  for (const method of ["select", "eq", "in", "ilike", "delete", "order", "limit"]) {
    builder[method] = (...args: unknown[]) => {
      calls.push([method, ...args]);
      return builder;
    };
  }
  builder.then = (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
    Promise.resolve(result).then(resolve, reject);
  return builder;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.deletePublishedPages.mockResolvedValue(2);
  mocks.deleteUserConnectedAccounts.mockResolvedValue({ deleted: 1, failed: 0 });
  mocks.rpc.mockResolvedValue({ error: null });
});

describe("eraseCategory", () => {
  it("deletes the KV copies first, then only THIS user's page rows", async () => {
    const calls: Call[] = [];
    mocks.from.mockImplementation((table: string) => {
      if (table !== "user_pages") throw new Error(`unexpected table ${table}`);
      return query(
        { data: [{ slug: "a".repeat(32) }, { slug: "b".repeat(32) }], error: null },
        calls,
      );
    });

    const removed = await eraseCategory(scope, "pages");

    expect(mocks.deletePublishedPages).toHaveBeenCalledWith(
      ["a".repeat(32), "b".repeat(32)],
      { baseUrl: "https://my.sahbi.tn/cloud" },
    );
    // Every query is scoped by the ids resolved from the session, never by
    // anything the caller typed.
    expect(calls).toContainEqual(["in", "user_id", ["user-1", "user-2"]]);
    expect(calls).toContainEqual(["in", "slug", ["a".repeat(32), "b".repeat(32)]]);
    expect(removed).toEqual({ pages: 2, kv: 2 });
  });

  it("clears memory tables for the scope's users only", async () => {
    const calls: Call[] = [];
    mocks.from.mockImplementation((table: string) =>
      query({ data: [{ id: `${table}-1` }], error: null }, calls),
    );

    const removed = await eraseCategory(scope, "memory");

    expect(removed).toEqual({ preferences: 1, people: 1, commitments: 1, messages: 1 });
    expect(mocks.from.mock.calls.map(([table]) => table)).toEqual([
      "preferences",
      "people",
      "commitments",
      "messages",
    ]);
    // Ownership filter on every single delete.
    const ownershipCalls = calls.filter(([method, column]) => method === "in" && column === "user_id");
    expect(ownershipCalls).toHaveLength(4);
    for (const call of ownershipCalls) expect(call[2]).toEqual(["user-1", "user-2"]);
  });

  it("clears the scheduled jobs (reminders) of the scope", async () => {
    const calls: Call[] = [];
    mocks.from.mockImplementation((table: string) => {
      expect(table).toBe("scheduled_jobs");
      return query({ data: [{ id: "j1" }, { id: "j2" }, { id: "j3" }], error: null }, calls);
    });

    const removed = await eraseCategory(scope, "tasks");

    expect(removed).toEqual({ scheduled_jobs: 3 });
    expect(calls).toContainEqual(["in", "user_id", ["user-1", "user-2"]]);
  });

  it("revokes integrations by account and by user, and reports a Composio failure", async () => {
    const calls: Call[] = [];
    mocks.from.mockImplementation((table: string) =>
      query({ data: [{ id: `${table}-1` }], error: null }, calls),
    );
    mocks.deleteUserConnectedAccounts.mockResolvedValueOnce({ deleted: 1, failed: 0 });
    mocks.deleteUserConnectedAccounts.mockResolvedValueOnce({ deleted: 0, failed: 1 });

    await expect(eraseCategory(scope, "integrations")).rejects.toThrow(/Composio/);
    expect(calls).toContainEqual(["in", "account_id", ["acc-1"]]);
    expect(calls).toContainEqual(["in", "user_id", ["user-1", "user-2"]]);
    expect(mocks.deleteUserConnectedAccounts).toHaveBeenCalledWith("user-1");
    expect(mocks.deleteUserConnectedAccounts).toHaveBeenCalledWith("user-2");
  });
});

describe("eraseAccount", () => {
  it("deletes pages and revokes apps BEFORE the database rows", async () => {
    const calls: Call[] = [];
    mocks.from.mockImplementation((table: string) => {
      if (table === "user_pages") {
        return query({ data: [{ slug: "c".repeat(32) }], error: null }, calls);
      }
      return query({ data: [], error: null }, calls);
    });

    const result = await eraseAccount(scope);

    expect(mocks.deletePublishedPages).toHaveBeenCalledWith([ "c".repeat(32) ], {
      baseUrl: "https://my.sahbi.tn/cloud",
    });
    expect(mocks.rpc).toHaveBeenCalledWith("delete_account_data", {
      p_user_id: "user-1",
      p_account_id: "acc-1",
      p_phone: "+21620000001",
    });
    // KV deletion happens before the account row can disappear.
    expect(mocks.deletePublishedPages.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.rpc.mock.invocationCallOrder[0]!,
    );
    expect(result).toMatchObject({ pages: 1, composio: 2, finished: true });
  });

  it("stops before touching the database when the pages cannot be deleted", async () => {
    const calls: Call[] = [];
    mocks.from.mockImplementation((table: string) => {
      if (table === "user_pages") {
        return query({ data: [{ slug: "d".repeat(32) }], error: null }, calls);
      }
      return query({ data: [], error: null }, calls);
    });
    mocks.deletePublishedPages.mockRejectedValue(new Error("Publish failed (403)"));

    await expect(eraseAccount(scope)).rejects.toThrow(/403/);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
