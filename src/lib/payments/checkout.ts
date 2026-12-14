/**
 * Checkout creation (server): prices come from the catalogue, never from the
 * client. The intent snapshots the amount and the credits so a later price
 * change cannot alter a started payment.
 */

import { getAccountStore } from "@/lib/accounts";
import { getSupabaseAdmin } from "@/lib/supabase/client";

import {
  CheckoutError,
  resolveCheckoutItem,
  type CheckoutItem,
} from "./catalog";
import { configuredPaymentProvider, PaymentUnavailableError } from "./config";

export interface CheckoutResult {
  intentId: string;
  token: string;
  url: string;
  amountTnd: number;
  provider: string;
}

export async function createCheckout(input: {
  code: string;
  item: CheckoutItem;
  origin: string;
}): Promise<CheckoutResult> {
  const provider = configuredPaymentProvider();
  if (provider !== "sandbox") throw new PaymentUnavailableError();

  const summary = await (await getAccountStore()).get(input.code);
  if (!summary) throw new CheckoutError("Compte introuvable.");

  const admin = getSupabaseAdmin();
  const { count, error: countError } = await admin
    .from("payment_intents")
    .select("id", { count: "exact", head: true })
    .eq("account_id", summary.account.id)
    .eq("kind", "plan")
    .eq("status", "paid");
  if (countError) throw new Error(countError.message);

  const currentPlan = summary.account.plan ?? "free";
  const resolved = resolveCheckoutItem(input.item, {
    currentPlan,
    hasPaidBefore: (count ?? 0) > 0 || currentPlan !== "free",
  });

  const { data, error } = await admin
    .from("payment_intents")
    .insert({
      account_id: summary.account.id,
      kind: resolved.kind,
      plan: resolved.plan ?? null,
      period: resolved.period ?? null,
      pack_id: resolved.packId ?? null,
      amount_tnd: resolved.amountTnd,
      credits: resolved.credits,
      provider,
      metadata: { label: resolved.label, firstMonth: resolved.firstMonth },
    })
    .select("id, token")
    .single();
  if (error) throw new Error(error.message);

  const origin = input.origin.replace(/\/+$/, "");
  return {
    intentId: data.id,
    token: data.token,
    url: `${origin}/paiement/sandbox/${data.id}?token=${data.token}`,
    amountTnd: resolved.amountTnd,
    provider,
  };
}
