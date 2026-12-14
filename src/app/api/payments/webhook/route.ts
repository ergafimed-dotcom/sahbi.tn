/**
 * Payment provider webhook.
 *
 * Contract for the first real gateway adapter (Konnect, Paymee, Stripe…):
 * raw JSON body + `x-payment-signature: sha256=<hex HMAC-SHA256>` signed with
 * PAYMENT_WEBHOOK_SECRET.
 *
 *   { "intentId": "…", "status": "paid" | "failed",
 *     "providerRef": "…", "amountTnd": 49 }
 *
 * The signature is verified BEFORE anything is read, and a paid event only
 * goes through complete_payment(), which is idempotent (a retried webhook
 * never upgrades twice or adds credits twice).
 */

import { SERVER_ENV } from "@/lib/contracts/env";
import { verifyWebhookSignature } from "@/lib/payments/signature";
import { getSupabaseAdmin } from "@/lib/supabase/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface PaymentEvent {
  intentId?: string;
  status?: string;
  providerRef?: string;
  amountTnd?: number;
}

export async function POST(request: Request): Promise<Response> {
  const secret = process.env[SERVER_ENV.paymentWebhookSecret] ?? "";
  if (!secret) {
    return Response.json({ error: "Webhook non configuré." }, { status: 503 });
  }

  const raw = await request.text();
  const signature = request.headers.get("x-payment-signature") ?? "";
  if (!verifyWebhookSignature(raw, signature, secret)) {
    return Response.json({ error: "Signature invalide." }, { status: 401 });
  }

  let event: PaymentEvent;
  try {
    event = JSON.parse(raw) as PaymentEvent;
  } catch {
    return Response.json({ error: "Corps invalide." }, { status: 400 });
  }
  if (typeof event.intentId !== "string" || event.intentId.length === 0) {
    return Response.json({ error: "intentId manquant." }, { status: 400 });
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

  if (event.status === "failed") {
    const { error } = await admin
      .from("payment_intents")
      .update({ status: "failed" })
      .eq("id", event.intentId)
      .eq("status", "pending");
    if (error) return Response.json({ error: error.message }, { status: 500 });
    return Response.json({ ok: true, status: "failed" });
  }

  return Response.json({ ok: true, ignored: true });
}
