import { z } from "zod";

import { getAccountStore } from "@/lib/accounts";
import type {
  AccountMemorySummary,
  LinkedAccountIdentity,
  LinkedIdentity,
  ReferralRewardView,
} from "@/lib/contracts/account";
import { createSupabaseMemoryService } from "@/memory";
import { maskPhone } from "@/lib/phone";
import { clientKey, rateLimit, rateLimitResponse } from "@/lib/rate-limit";
import { getSupabaseAdmin } from "@/lib/supabase/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const actionSchema = z.object({
  code: z.string().trim().min(3).max(120),
  action: z.enum(["invite"]),
});

export async function GET(request: Request): Promise<Response> {
  const limited = rateLimit(`account:${clientKey(request)}`, { limit: 20, windowMs: 60_000 });
  if (!limited.allowed) return rateLimitResponse(limited);

  const code = new URL(request.url).searchParams.get("code") ?? "";
  const summary = await (await getAccountStore()).get(code);
  if (!summary) return Response.json({ error: "Compte introuvable." }, { status: 404 });

  const identities: LinkedIdentity[] = [];
  let primaryPhone: string | null = null;
  try {
    const { data, error } = await getSupabaseAdmin()
      .from("account_identities")
      .select("platform, phone, updated_at")
      .eq("account_id", summary.account.id)
      .order("created_at", { ascending: true });
    if (!error && data) {
      for (const row of data as Array<{ platform: string; phone: string; updated_at: string }>) {
        primaryPhone ??= row.phone;
        identities.push({
          platform: row.platform,
          phone: maskPhone(row.phone),
          updatedAt: row.updated_at,
        });
      }
    }
  } catch {
    // The identity table may not be applied yet: the account still loads.
  }

  const memory: AccountMemorySummary = {
    linked: false,
    preferences: [],
    openCommitments: [],
    peopleCount: 0,
  };
  if (primaryPhone) {
    try {
      const memoryService = createSupabaseMemoryService();
      const user = await memoryService.accounts.getOrCreateByPhone(primaryPhone);
      const preferences = await memoryService.preferences.list(user.id);
      const commitments = await memoryService.commitments.list(user.id, { status: "open" });
      const people = await memoryService.people.list(user.id);
      memory.linked = true;
      memory.preferences = preferences.slice(0, 5).map((item) => ({
        key: item.key,
        value: item.value,
      }));
      memory.openCommitments = commitments.slice(0, 5).map((item) => ({
        title: item.title,
        status: item.status,
        dueAt: item.due_at,
      }));
      memory.peopleCount = people.length;
    } catch {
      // Memory tables may be unavailable: the account still loads.
    }
  }

  const linkedIdentities: LinkedAccountIdentity[] = [];
  try {
    const { data, error } = await getSupabaseAdmin()
      .from("account_linked_identities")
      .select("provider, identifier, verified_at")
      .eq("account_id", summary.account.id)
      .order("created_at", { ascending: true });
    if (!error && data) {
      for (const row of data as Array<{
        provider: string;
        identifier: string;
        verified_at: string;
      }>) {
        linkedIdentities.push({
          provider: row.provider,
          identifier: row.identifier,
          verifiedAt: row.verified_at,
        });
      }
    }
  } catch {
    // 0007 may not be applied yet: the account still loads.
  }

  const referrals: ReferralRewardView[] = [];
  try {
    const { data, error } = await getSupabaseAdmin()
      .from("referral_rewards")
      .select("id, status, amount, created_at, qualified_at")
      .eq("host_account_id", summary.account.id)
      .order("created_at", { ascending: false })
      .limit(20);
    if (!error && data) {
      for (const row of data as Array<{
        id: string;
        status: "pending" | "qualified" | "capped";
        amount: number;
        created_at: string;
        qualified_at: string | null;
      }>) {
        referrals.push({
          id: row.id,
          status: row.status,
          amount: row.amount,
          createdAt: row.created_at,
          qualifiedAt: row.qualified_at,
        });
      }
    }
  } catch {
    // 0008 may not be applied yet: the account still loads.
  }

  return Response.json({ ...summary, identities, linkedIdentities, referrals, memory });
}

export async function POST(request: Request): Promise<Response> {
  const limited = rateLimit(`account:${clientKey(request)}`, { limit: 20, windowMs: 60_000 });
  if (!limited.allowed) return rateLimitResponse(limited);

  try {
    const body = actionSchema.parse(await request.json());
    const accounts = await getAccountStore();

    switch (body.action) {
      case "invite":
        return Response.json(await accounts.getReferral(body.code));
    }
  } catch (error) {
    const message =
      error instanceof z.ZodError
        ? "Requête invalide."
        : error instanceof Error
          ? error.message
          : "Erreur inconnue.";
    return Response.json({ error: message }, { status: 400 });
  }
}
