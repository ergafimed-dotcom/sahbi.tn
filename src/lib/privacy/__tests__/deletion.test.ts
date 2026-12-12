import { access, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it } from "vitest";

import {
  confirmAccountDeletion,
  DELETION_CODE_TTL_MS,
  DELETION_EXECUTE_AFTER_MS,
  deletionConfirmedCard,
  deletionOfferCard,
  generateDeletionCode,
  hashDeletionCode,
  purgeDueDeletions,
} from "../deletion";

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

/** Fake admin for the purge: one select returning rows + an rpc recorder. */
function purgeAdmin(rows: unknown[]) {
  const rpcCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const client = {
    from() {
      const query = {
        select: () => query,
        eq: () => query,
        lte: () => query,
        limit: () => query,
        maybeSingle: async () => ({
          data: Array.isArray(rows) ? rows[0] ?? null : rows,
          error: null,
        }),
        then: (resolve: (value: unknown) => unknown) =>
          Promise.resolve({ data: rows, error: null }).then(resolve),
      };
      return query;
    },
    rpc: async (name: string, args: Record<string, unknown>) => {
      rpcCalls.push({ name, args });
      return { data: {}, error: null };
    },
  } as unknown as SupabaseClient;
  return { client, rpcCalls };
}

interface PendingRow {
  id: string;
  code_hash: string;
  attempts: number;
  requested_at: string;
}

/** Minimal fake of the Supabase query chain used by the confirmation. */
function fakeAdmin(pending: PendingRow | null) {
  const updates: Array<{ table: string; payload: Record<string, unknown> }> = [];
  const client = {
    from(table: string) {
      let op: "select" | "update" = "select";
      let payload: Record<string, unknown> = {};
      const query = {
        select: () => query,
        eq: () => query,
        in: () => query,
        order: () => query,
        limit: () => query,
        update: (value: Record<string, unknown>) => {
          op = "update";
          payload = value;
          return query;
        },
        maybeSingle: async () => ({
          data: op === "select" ? (Array.isArray(pending) ? pending[0] ?? null : pending) : null,
          error: null,
        }),
        then: (resolve: (value: unknown) => unknown) => {
          if (op === "update") updates.push({ table, payload });
          return Promise.resolve({
            data: op === "update" ? [{ id: "req-1" }] : null,
            error: null,
          }).then(resolve);
        },
      };
      return query;
    },
  } as unknown as SupabaseClient;
  return { client, updates };
}

describe("confirmAccountDeletion", () => {
  const now = Date.parse("2026-12-11T12:00:00Z");
  const fresh = new Date(now - 60_000).toISOString();

  it("schedules exactly seven days when the code matches", async () => {
    const { client, updates } = fakeAdmin({
      id: "req-1",
      code_hash: hashDeletionCode("123456"),
      attempts: 0,
      requested_at: fresh,
    });
    const result = await confirmAccountDeletion({
      admin: client,
      phone: "+21620000000",
      code: "123456",
      now,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(Date.parse(result.executeAfter) - now).toBe(DELETION_EXECUTE_AFTER_MS);
    }
    expect(updates[0]?.payload.status).toBe("confirmed");
  });

  it("counts a wrong attempt instead of confirming", async () => {
    const { client, updates } = fakeAdmin({
      id: "req-1",
      code_hash: hashDeletionCode("123456"),
      attempts: 1,
      requested_at: fresh,
    });
    const result = await confirmAccountDeletion({
      admin: client,
      phone: "+21620000000",
      code: "999999",
      now,
    });
    expect(result).toEqual({ ok: false, reason: "wrong", attemptsLeft: 3 });
    expect(updates[0]?.payload).toEqual({ attempts: 2 });
  });

  it("expires an old code and locks after five attempts", async () => {
    const expired = fakeAdmin({
      id: "req-1",
      code_hash: hashDeletionCode("123456"),
      attempts: 0,
      requested_at: new Date(now - DELETION_CODE_TTL_MS - 1_000).toISOString(),
    });
    expect(
      await confirmAccountDeletion({
        admin: expired.client,
        phone: "+21620000000",
        code: "123456",
        now,
      }),
    ).toEqual({ ok: false, reason: "expired" });

    const locked = fakeAdmin({
      id: "req-1",
      code_hash: hashDeletionCode("123456"),
      attempts: 5,
      requested_at: fresh,
    });
    expect(
      await confirmAccountDeletion({
        admin: locked.client,
        phone: "+21620000000",
        code: "123456",
        now,
      }),
    ).toEqual({ ok: false, reason: "locked" });
  });

  it("revokes external accounts before erasing, and retries on failure", async () => {
    const base = await mkdtemp(join(tmpdir(), "sahbi-purge-"));
    dirs.push(base);
    await mkdir(join(base, "data", "pending-reminders"), { recursive: true });
    const pendingFile = join(base, "data", "pending-reminders", "21620000000.json");
    await writeFile(pendingFile, "{}");

    const rows = [
      {
        id: "d1",
        status: "confirmed",
        user_id: "u1",
        account_id: "a1",
        phone: "+21620000000",
        execute_after: "2026-12-18T00:00:00Z",
      },
    ];
    const now = Date.parse("2026-12-19T00:00:00Z");

    const ok = purgeAdmin(rows);
    const result = await purgeDueDeletions({
      admin: ok.client,
      now,
      localBaseDir: base,
      removeExternalAccounts: async () => ({ deleted: 1, failed: 0 }),
    });
    expect(result.purged).toBe(1);
    expect(ok.rpcCalls).toEqual([
      {
        name: "delete_account_data",
        args: { p_user_id: "u1", p_account_id: "a1", p_phone: "+21620000000" },
      },
    ]);
    await expect(access(pendingFile)).rejects.toThrow();

    await writeFile(pendingFile, "{}");
    const failing = purgeAdmin(rows);
    const failedResult = await purgeDueDeletions({
      admin: failing.client,
      now,
      localBaseDir: base,
      removeExternalAccounts: async () => ({ deleted: 0, failed: 1 }),
    });
    expect(failedResult.failed).toBe(1);
    expect(failing.rpcCalls).toHaveLength(0);
    await expect(access(pendingFile)).resolves.toBeUndefined();
  });

  it("says none when there is no pending request", async () => {
    const { client } = fakeAdmin(null);
    expect(
      await confirmAccountDeletion({
        admin: client,
        phone: "+21620000000",
        code: "123456",
        now,
      }),
    ).toEqual({ ok: false, reason: "none" });
  });
});

describe("deletion codes", () => {
  it("generates a six-digit code", () => {
    for (let i = 0; i < 20; i++) {
      expect(generateDeletionCode()).toMatch(/^\d{6}$/);
    }
  });

  it("hashes stably and differently per code", () => {
    expect(hashDeletionCode("123456")).toBe(hashDeletionCode(" 123456 "));
    expect(hashDeletionCode("123456")).not.toBe(hashDeletionCode("123457"));
    expect(hashDeletionCode("123456")).toMatch(/^[a-f0-9]{64}$/);
  });
});

describe("deletion cards", () => {
  it("states the consequences and the code before confirmation", () => {
    const card = deletionOfferCard("654321");
    expect(card).toContain("654321");
    expect(card).toContain("7 أيام");
    expect(card).toContain("تتوقف المساعدة فوراً");
    expect(card).toContain("تراجع");
  });

  it("gives the exact date and a rollback path after confirmation", () => {
    const card = deletionConfirmedCard("2026-12-18T09:00:00.000Z", "654321");
    expect(card).toContain("2026-12-18");
    expect(card).toContain("654321");
    expect(card).toContain("تراجع عن الحذف");
    expect(card).toContain("بيانات مفاتيح الأطراف");
  });
});
