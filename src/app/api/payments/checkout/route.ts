/**
 * Starts a checkout for a plan or a credit pack.
 *
 * POST { code: "CONNECT:…", item: { kind: "plan", plan, period } | { kind: "pack", packId } }
 * -> { intentId, token, url, amountTnd, provider }
 *
 * The code is the account credential (same model as /compte); the amount is
 * always resolved server-side from the catalogue.
 */

import { z } from "zod";

import { parseCheckoutItem, CheckoutError } from "@/lib/payments/catalog";
import { createCheckout } from "@/lib/payments/checkout";
import { PaymentUnavailableError } from "@/lib/payments/provider";
import { clientKey, rateLimit, rateLimitResponse } from "@/lib/rate-limit";
import { logger } from "@/lib/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  code: z.string().trim().min(4).max(120),
  item: z.unknown(),
});

export async function POST(request: Request): Promise<Response> {
  const limited = rateLimit(`checkout:${clientKey(request)}`, {
    limit: 10,
    windowMs: 60_000,
  });
  if (!limited.allowed) return rateLimitResponse(limited);

  const body = await request.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "Requête invalide." }, { status: 400 });
  }

  const item = parseCheckoutItem(parsed.data.item);
  if (!item) return Response.json({ error: "Article invalide." }, { status: 400 });

  try {
    const result = await createCheckout({
      code: parsed.data.code,
      item,
      origin: new URL(request.url).origin,
    });
    return Response.json(result);
  } catch (error) {
    if (error instanceof PaymentUnavailableError) {
      return Response.json(
        { error: "payment_unavailable", message: error.message },
        { status: 503 },
      );
    }
    if (error instanceof CheckoutError) {
      return Response.json({ error: error.message }, { status: 400 });
    }
    logger.error("payments.checkout_failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    return Response.json({ error: "Paiement impossible maintenant." }, { status: 500 });
  }
}
