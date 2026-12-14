/**
 * Webhook signature helpers (pure, node crypto).
 *
 * Contract for the generic /api/payments/webhook route: the provider sends
 * the raw JSON body with `x-payment-signature: <hex HMAC-SHA256 of the body>`,
 * using PAYMENT_WEBHOOK_SECRET. A real gateway adapter replaces this with its
 * own scheme, but the verify-then-fulfil order stays the same.
 */

import { createHmac, timingSafeEqual } from "node:crypto";

export function signWebhookPayload(rawBody: string, secret: string): string {
  return createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
}

export function verifyWebhookSignature(
  rawBody: string,
  signature: string,
  secret: string,
): boolean {
  if (!rawBody || !signature || !secret) return false;
  const provided = signature.trim().replace(/^sha256=/i, "");
  if (!/^[0-9a-f]+$/i.test(provided)) return false;

  const expected = signWebhookPayload(rawBody, secret);
  const a = Buffer.from(provided, "hex");
  const b = Buffer.from(expected, "hex");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
