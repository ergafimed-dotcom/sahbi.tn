/**
 * Sandbox checkout completion (test mode only).
 *
 * POST { intentId, token, outcome: "paid" | "failed" }
 *
 * Refused unless PAYMENT_PROVIDER=sandbox. The token comes from the intent URL,
 * and a successful payment goes through the same idempotent complete_payment()
 * RPC a real provider webhook will use.
 */

import { z } from "zod";

import { configuredPaymentProvider } from "@/lib/payments/config";
import { getPaymentIntent, tokenMatches } from "@/lib/payments/intents";
import { getSupabaseAdmin } from "@/lib/supabase/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const schema = z.object({
  intentId: z.string().regex(UUID, "intentId invalide."),
  token: z.string().min(10).max(200),
  outcome: z.enum(["paid", "failed"]),
});

export async function POST(request: Request): Promise<Response> {
  if (configuredPaymentProvider() !== "sandbox") {
    return Response.json({ error: "payment_unavailable" }, { status: 503 });
  }

  const body = await request.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "Requête invalide." }, { status: 400 });
  }

  const admin = getSupabaseAdmin();
  const intent = await getPaymentIntent(admin, parsed.data.intentId).catch(() => null);
  if (!intent || !tokenMatches(parsed.data.token, intent.token)) {
    return Response.json({ error: "Paiement introuvable." }, { status: 404 });
  }

  // Replaying the confirmation is harmless: it never pays twice.
  if (intent.status === "paid") {
    return Response.json({ ok: true, status: "paid" });
  }
  if (intent.status !== "pending") {
    return Response.json({ ok: false, status: intent.status }, { status: 409 });
  }

  if (parsed.data.outcome === "failed") {
    const { error } = await admin
      .from("payment_intents")
      .update({ status: "failed" })
      .eq("id", intent.id)
      .eq("status", "pending");
    if (error) return Response.json({ error: error.message }, { status: 500 });
    return Response.json({ ok: true, status: "failed" });
  }

  const { data, error } = await admin.rpc("complete_payment", {
    p_intent_id: intent.id,
    p_provider_ref: "sandbox",
  });
  if (error) return Response.json({ error: error.message }, { status: 500 });

  return Response.json({ ok: true, status: "paid", result: data });
}
