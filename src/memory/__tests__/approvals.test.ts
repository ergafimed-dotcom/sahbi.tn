import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { APPROVAL_TTL_MS, type ApprovalService } from "@/lib/contracts";

import { createInMemoryApprovalService } from "../in-memory";
import { createSupabaseApprovalService } from "../supabase";

const NOW = new Date("2026-06-01T12:00:00.000Z");
const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";

interface ApprovalHarness {
  service: ApprovalService;
  userA: string;
  userB: string;
}

/**
 * Shared behavior suite: the same expectations run against every
 * implementation. The Supabase harness needs a live database, so it is only
 * registered when SAHBI_TEST_SUPABASE=1 (see supabase.ts creation below).
 */
const harnesses: Array<[string, () => Promise<ApprovalHarness>]> = [
  [
    "in-memory",
    async () => ({
      service: createInMemoryApprovalService(),
      userA: USER_A,
      userB: USER_B,
    }),
  ],
];

if (process.env.SAHBI_TEST_SUPABASE === "1") {
  harnesses.push([
    "supabase",
    async () => {
      const { createSupabaseMemoryService } = await import("../supabase");
      const memory = createSupabaseMemoryService();
      const suffix = Date.now().toString().slice(-8);
      const userA = await memory.accounts.getOrCreateByPhone(`+2169${suffix}0`);
      const userB = await memory.accounts.getOrCreateByPhone(`+2169${suffix}1`);
      return { service: createSupabaseApprovalService(), userA: userA.id, userB: userB.id };
    },
  ]);
}

describe.each(harnesses)("approval service behavior (%s)", (_name, createHarness) => {
  let harness: ApprovalHarness;

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    harness = await createHarness();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const expiresIn = (ms: number) => new Date(NOW.getTime() + ms).toISOString();

  it("requests a pending approval with expiry and payload", async () => {
    const approval = await harness.service.request({
      user_id: harness.userA,
      action_type: "send_message",
      preview_summary: "Envoyer un message à Sami",
      expires_at: expiresIn(APPROVAL_TTL_MS),
      action_payload: { to: "Sami" },
    });
    expect(approval.status).toBe("pending");
    expect(approval.resolved_at).toBeNull();
    expect(approval.action_payload).toEqual({ to: "Sami" });
    expect(approval.created_at).toBe(NOW.toISOString());

    expect(await harness.service.get(harness.userA, approval.approval_id)).toEqual(approval);
    // Per-user isolation: another user never sees it.
    expect(await harness.service.get(harness.userB, approval.approval_id)).toBeNull();
  });

  it("rejects malformed request input", async () => {
    await expect(
      harness.service.request({
        user_id: harness.userA,
        action_type: "send_message",
        preview_summary: "x",
        expires_at: "not-a-date",
      }),
    ).rejects.toMatchObject({ code: "MALFORMED_PAYLOAD" });
  });

  it("findPending returns the most recent non-expired pending approval", async () => {
    const older = await harness.service.request({
      user_id: harness.userA,
      action_type: "send_message",
      preview_summary: "older",
      expires_at: expiresIn(APPROVAL_TTL_MS),
    });
    vi.setSystemTime(new Date(NOW.getTime() + 1000));
    const newer = await harness.service.request({
      user_id: harness.userA,
      action_type: "make_payment",
      preview_summary: "newer",
      expires_at: expiresIn(APPROVAL_TTL_MS),
    });

    const pending = await harness.service.findPending(harness.userA);
    expect(pending?.approval_id).toBe(newer.approval_id);
    expect(pending?.approval_id).not.toBe(older.approval_id);
    expect(await harness.service.findPending(harness.userB)).toBeNull();
  });

  it("findPending lazily expires overdue approvals", async () => {
    const approval = await harness.service.request({
      user_id: harness.userA,
      action_type: "send_message",
      preview_summary: "expires now",
      expires_at: NOW.toISOString(),
    });

    expect(await harness.service.findPending(harness.userA)).toBeNull();
    const stored = await harness.service.get(harness.userA, approval.approval_id);
    expect(stored?.status).toBe("expired");
    expect(stored?.resolved_at).toBe(NOW.toISOString());
  });

  it("resolve only transitions pending -> approved/rejected once", async () => {
    const approval = await harness.service.request({
      user_id: harness.userA,
      action_type: "schedule_event",
      preview_summary: "Réunion demain",
      expires_at: expiresIn(APPROVAL_TTL_MS),
    });

    // Wrong user cannot resolve.
    expect(await harness.service.resolve(harness.userB, approval.approval_id, "approved")).toBeNull();

    const approved = await harness.service.resolve(
      harness.userA,
      approval.approval_id,
      "approved",
    );
    expect(approved?.status).toBe("approved");
    expect(approved?.resolved_at).toBe(NOW.toISOString());

    // A resolved approval never transitions again.
    expect(await harness.service.resolve(harness.userA, approval.approval_id, "rejected")).toBeNull();
    expect((await harness.service.get(harness.userA, approval.approval_id))?.status).toBe(
      "approved",
    );
  });

  it("resolve rejects an already expired approval and marks it expired", async () => {
    const approval = await harness.service.request({
      user_id: harness.userA,
      action_type: "external_api",
      preview_summary: "Call API",
      expires_at: expiresIn(1000),
    });
    vi.setSystemTime(new Date(NOW.getTime() + 2000));

    expect(await harness.service.resolve(harness.userA, approval.approval_id, "approved")).toBeNull();
    expect((await harness.service.get(harness.userA, approval.approval_id))?.status).toBe(
      "expired",
    );
  });

  it("expire(now) bulk-marks overdue pending approvals and returns the count", async () => {
    const overdue1 = await harness.service.request({
      user_id: harness.userA,
      action_type: "send_message",
      preview_summary: "overdue 1",
      expires_at: expiresIn(1000),
    });
    const overdue2 = await harness.service.request({
      user_id: harness.userA,
      action_type: "social_post",
      preview_summary: "overdue 2",
      expires_at: expiresIn(2000),
    });
    const stillValid = await harness.service.request({
      user_id: harness.userA,
      action_type: "make_payment",
      preview_summary: "valid",
      expires_at: expiresIn(60_000),
    });
    const otherUserOverdue = await harness.service.request({
      user_id: harness.userB,
      action_type: "send_message",
      preview_summary: "other user overdue",
      expires_at: expiresIn(1000),
    });

    const later = new Date(NOW.getTime() + 10_000).toISOString();
    expect(await harness.service.expire(later)).toBe(3);

    expect((await harness.service.get(harness.userA, overdue1.approval_id))?.status).toBe("expired");
    expect((await harness.service.get(harness.userA, overdue2.approval_id))?.status).toBe("expired");
    expect((await harness.service.get(harness.userA, stillValid.approval_id))?.status).toBe(
      "pending",
    );
    expect((await harness.service.get(harness.userB, otherUserOverdue.approval_id))?.status).toBe(
      "expired",
    );
    // Running it again is a no-op.
    expect(await harness.service.expire(later)).toBe(0);
  });
});
