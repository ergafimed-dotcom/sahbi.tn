import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
  ilike: vi.fn(),
  limit: vi.fn(),
  eq: vi.fn(),
  maybeSingle: vi.fn(),
}));

vi.mock("@/lib/supabase/client", () => ({
  getSupabaseAdmin: () => ({ from: mocks.from, rpc: mocks.rpc }),
}));

import { POST } from "@/app/api/inviter/route";
import { GOVERNORATES, HELP_AREAS } from "@/lib/tunisia";

function request(whatsapp = "+216 28 287 799"): Request {
  return new Request("http://localhost/api/inviter", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.9" },
    body: JSON.stringify({
      firstName: "Test",
      lastName: "User",
      email: "probe@example.com",
      helpArea: HELP_AREAS[0]!.fr,
      governorate: GOVERNORATES[0]!.fr,
      whatsapp,
      acceptedTerms: true,
    }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.from.mockImplementation((table: string) => {
    if (table === "account_identities") return { select: () => ({ ilike: mocks.ilike }) };
    if (table === "accounts") return { select: () => ({ eq: mocks.eq }) };
    throw new Error(`unexpected table ${table}`);
  });
  mocks.ilike.mockReturnValue({ limit: mocks.limit });
  mocks.eq.mockReturnValue({ maybeSingle: mocks.maybeSingle });
});

describe("POST /api/inviter", () => {
  it("returns the original code and account state for a known number, never minting", async () => {
    mocks.limit.mockResolvedValue({
      data: [{ phone: "28287799", account_id: "acc-1" }],
      error: null,
    });
    mocks.maybeSingle.mockResolvedValue({
      data: { referral_code: "SAHBI-ABC123", credits: 0, plan: "free" },
      error: null,
    });

    const response = await POST(request());
    const body = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      existing: true,
      exhausted: true,
      credits: 0,
      request: { inviteCode: "SAHBI-ABC123" },
    });
    // The number was normalized to E.164 and searched by its national part.
    expect(mocks.ilike).toHaveBeenCalledWith("phone", "%28287799");
    // Never a new code: the minting RPC is not even called.
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("fails closed (503) when the identity check itself fails", async () => {
    mocks.limit.mockResolvedValue({ data: null, error: { message: "db down" } });

    const response = await POST(request());

    expect(response.status).toBe(503);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("mints only for an unknown number", async () => {
    mocks.limit.mockResolvedValue({ data: [], error: null });
    mocks.rpc.mockResolvedValue({
      data: {
        created: true,
        request: {
          invite_code: "WA.ME-REF-ABC123",
          first_name: "Test",
          last_name: "User",
          created_at: "2026-12-16T00:00:00.000Z",
        },
      },
      error: null,
    });

    const response = await POST(request());
    const body = (await response.json()) as { request?: { inviteCode?: string } };

    expect(response.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith(
      "create_invitation_request",
      expect.objectContaining({ p_whatsapp: "+21628287799" }),
    );
    expect(body.request?.inviteCode).toBe("WA.ME-REF-ABC123");
  });
});
