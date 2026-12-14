/**
 * Payment provider webhook.
 *
 * The active adapter (see src/lib/payments/provider.ts) verifies the request
 * with its own signature scheme and maps it to a VerifiedPaymentEvent. The
 * fulfilment below is provider-independent and idempotent: a retried webhook
 * never upgrades twice or adds credits twice (complete_payment locks the row).
 *
 * Generic sandbox contract:
 *   raw JSON body + `x-payment-signature: sha256=<hex HMAC-SHA256>`
 *   signed with PAYMENT_WEBHOOK_SECRET:
 *   { "intentId": "…", "status": "paid" | "failed",
 *     "providerRef": "…", "amountTnd": 49 }
 */

import { PaymentUnavailableError, getPaymentProvider } from "@/lib/payments/provider";
import { getSupabaseAdmin } from "@/lib/supabase/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const provider = getPaymentProvider();
  const raw = await request.text();

  let event;
  try {
    event = await provider.verifyWebhook({
      rawBody: raw,
      headers: Object.fromEntries(request.headers),
    });
  } catch (error) {
    if (error instanceof PaymentUnavailableError) {
      return Response.json({ error: "Webhook non configuré." }, { status: 503 });
    }
    return Response.json(
      { error: error instanceof Error ? error.message : "Webhook impossible." },
      { status: 503 },
    );
  }

  if (!event) {
    return Response.json({ error: "Signature ou corps invalide." }, { status: 401 });
  }

  const admin = getSupabaseAdmin();

  if (event.status === "paid") {
    const { data, error } = await admin.rpc("complete_payment", {
      p_intent_id: event.intentId,
      p_provider_ref: event.providerRef ?? null,
      p_amount_tnd: typeof event.amountTnd === "number" ? event.amountTnd : null,
    });
    if (error) return Response.json({ error: error.message }, { status: 500 });
    return Response.json({ ok: true, result: data });
  }

  const { error } = await admin
    .from("payment_intents")
    .update({ status: "failed" })
    .eq("id", event.intentId)
    .eq("status", "pending");
  if (error) return Response.json({ error: error.message }, { status: 500 });
  return Response.json({ ok: true, status: "failed" });
}
