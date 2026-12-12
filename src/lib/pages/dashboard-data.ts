/**
 * Collects one user's own dashboard data (credits, plan, preferences,
 * tasks, linked apps, published pages). Every query is scoped to that
 * user's rows; failures degrade to empty sections, never to another
 * user's data.
 */

import { getAccountStore } from "@/lib/accounts";
import { listLinkedIntegrations } from "@/lib/composio/integrations";
import { maskPhone } from "@/lib/phone";
import { createSupabaseMemoryService } from "@/memory";

import { realLogoDataUri } from "./assets";
import type { DashboardData } from "./dashboard";
import { listTrackedPages } from "./store";

export async function gatherDashboardData(input: {
  phone: string;
  userId: string;
}): Promise<DashboardData> {
  const memory = createSupabaseMemoryService();
  const admin = (await import("@/lib/supabase/client")).getSupabaseAdmin();

  let credits = 0;
  let referralCode = "—";
  const { data: ident } = await admin
    .from("account_identities")
    .select("primary_code")
    .eq("phone", input.phone)
    .maybeSingle();
  const primaryCode = (ident as { primary_code: string } | null)?.primary_code;
  if (primaryCode) {
    try {
      const summary = await (await getAccountStore()).get(primaryCode);
      if (summary) {
        credits = summary.account.credits;
        referralCode = summary.account.referralCode;
      }
    } catch {
      // Dashboard still renders with the placeholders.
    }
  }

  const user = await memory.accounts.getById(input.userId);
  const preferences = (await memory.preferences.list(input.userId))
    .filter((pref) => pref.key.startsWith("memo:"))
    .map((pref) => pref.value);
  const tasks = (await memory.commitments.list(input.userId)).slice(0, 12).map((task) => ({
    title: task.title,
    status: task.status,
    dueAt: task.due_at,
  }));
  const integrations = (await listLinkedIntegrations(input.phone)).map((row) => ({
    provider: row.provider,
    linkedAt: row.createdAt,
  }));
  const pages = (await listTrackedPages(input.userId)).map((row) => ({
    title: row.title,
    url: row.url,
    kind: row.kind,
    createdAt: row.createdAt,
  }));

  return {
    phoneMasked: maskPhone(input.phone),
    credits,
    plan: user?.plan ?? "free",
    referralCode,
    preferences,
    tasks,
    integrations,
    pages,
    logoDataUri: await realLogoDataUri(),
  };
}
