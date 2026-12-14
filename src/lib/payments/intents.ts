/**
 * Payment intents: one row per checkout, read by the sandbox and the receipt
 * pages. The token is the unguessable link credential (never the account code).
 */

import { createHash, timingSafeEqual } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

export interface PaymentIntentRow {
  id: string;
  account_id: string;
  kind: "plan" | "pack";
  plan: string | null;
  period: string | null;
  pack_id: string | null;
  amount_tnd: number;
  credits: number;
  status: "pending" | "paid" | "failed" | "cancelled";
  provider: string;
  provider_ref: string | null;
  token: string;
  metadata: { label?: { fr?: string; ar?: string }; firstMonth?: boolean } | null;
  created_at: string;
  paid_at: string | null;
}

export async function getPaymentIntent(
  admin: SupabaseClient,
  id: string,
): Promise<PaymentIntentRow | null> {
  const { data, error } = await admin
    .from("payment_intents")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as PaymentIntentRow | null) ?? null;
}

/** Constant-time token comparison (hash first: lengths may differ). */
export function tokenMatches(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  const a = createHash("sha256").update(provided).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}
